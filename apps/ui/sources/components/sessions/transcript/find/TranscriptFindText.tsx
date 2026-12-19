import * as React from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import { Text } from '@/components/ui/text/Text';
import type { Message } from '@/sync/domains/messages/messageTypes';
import { buildMessageRouteId } from '@/sync/domains/messages/messageRouteIds';
import { lightTextColors } from '@/theme/tokens/surfaceAndTextColors';

import { readableMarkdown, transcriptFindPattern, type TranscriptFindMatch } from './transcriptFindMatches';

type FindTextState = Readonly<{
    query: string;
    active: TranscriptFindMatch;
    counts: ReadonlyMap<string, number>;
}>;

const FindTextContext = React.createContext<FindTextState | null>(null);
export const PublishFindText = React.createContext<React.Dispatch<React.SetStateAction<FindTextState | null>> | null>(null);

export function TranscriptFindTextProvider({ children }: { children: React.ReactNode }) {
    const [state, publish] = React.useState<FindTextState | null>(null);
    return (
        <PublishFindText.Provider value={publish}>
            <FindTextContext.Provider value={state}>{children}</FindTextContext.Provider>
        </PublishFindText.Provider>
    );
}

const styles = StyleSheet.create(theme => ({
    hit: { color: lightTextColors.primary, backgroundColor: theme.colors.accent.yellow },
    active: { color: lightTextColors.primary, backgroundColor: theme.colors.accent.orange },
}));

// Native rich text and older webviews have no addressable DOM ranges. Only matching
// messages use selectable, marked plain text while Find is open.
export function TranscriptFindText(props: Readonly<{
    message: Message;
    markdown: string | null;
    style: StyleProp<TextStyle>;
    children: React.ReactNode;
}>) {
    const find = React.useContext(FindTextContext);
    if (!find || !props.markdown) return props.children;
    const id = buildMessageRouteId(props.message);
    if (!find.counts.has(id)) return props.children;
    const text = readableMarkdown(props.markdown);
    const parts: React.ReactNode[] = [];
    let offset = 0;
    for (const hit of text.matchAll(transcriptFindPattern(find.query))) {
        const active = find.active.routeMessageId === id && find.active.start === hit.index;
        parts.push(text.slice(offset, hit.index), (
            <Text key={hit.index} style={active ? styles.active : styles.hit}>{hit[0]}</Text>
        ));
        offset = hit.index + hit[0].length;
    }
    return parts.length ? <Text selectable style={props.style}>{parts}{text.slice(offset)}</Text> : props.children;
}

// Keep the precise hit visible even if the underlying tool is folded or the native
// list can only jump to the start of a multi-screen message.
export function TranscriptFindExcerpt({ match, length }: { match: TranscriptFindMatch; length: number }) {
    const { text, start } = match;
    const end = start + length;
    return (
        <Text numberOfLines={3}>
            {text.slice(Math.max(0, start - 24), start).replace(/\s+/g, ' ')}
            <Text style={styles.active}>{text.slice(start, end)}</Text>
            {text.slice(end, end + 24).replace(/\s+/g, ' ')}
        </Text>
    );
}
