import * as React from 'react';

import type { Message } from '@/sync/domains/messages/messageTypes';

import { findTranscriptMessageMatches, type TranscriptFindMatch } from './transcriptFindMatches';

export type TranscriptFindState = Readonly<{
    total: number;
    /** Index into the oldest-first match list, or null when nothing matches. */
    activeIndex: number | null;
    activeMatch: TranscriptFindMatch | null;
    counts: ReadonlyMap<string, number>;
    goOlder: () => void;
    goNewer: () => void;
    /** Re-lands on the first match, e.g. once older history has loaded into the search. */
    restart: () => void;
}>;

type Selection = Readonly<{ query: string; routeMessageId: string; occurrence: number }>;

/**
 * Find-in-transcript state, browser-style and matching 0.3's Find: a new query lands on the first
 * (oldest loaded) match, next moves newer, previous moves older, and both wrap. The selected match
 * is held by identity, so messages streaming in keep the current match instead of moving the reader.
 */
export function useTranscriptFind(params: Readonly<{
    messageIdsOldestFirst: readonly string[];
    messagesById: Readonly<Record<string, Message>>;
    query: string;
    jumpToMatch: (match: TranscriptFindMatch) => void;
}>): TranscriptFindState {
    const { messageIdsOldestFirst, messagesById, query } = params;
    const normalizedQuery = query.trim();
    const matches = React.useMemo(
        () => findTranscriptMessageMatches({ messageIdsOldestFirst, messagesById, query: normalizedQuery }),
        [messageIdsOldestFirst, messagesById, normalizedQuery],
    );
    const [selection, setSelection] = React.useState<Selection | null>(null);
    if (selection && selection.query !== normalizedQuery) setSelection(null);
    const counts = React.useMemo(() => {
        const byRoute = new Map<string, number>();
        for (const match of matches) byRoute.set(match.routeMessageId, match.occurrence + 1);
        return byRoute;
    }, [matches]);

    let activeIndex: number | null = null;
    if (matches.length > 0) {
        const selectedIndex = selection?.query === normalizedQuery
            ? matches.findIndex(match => match.routeMessageId === selection.routeMessageId && match.occurrence === selection.occurrence)
            : -1;
        activeIndex = selectedIndex >= 0 ? selectedIndex : 0;
    }
    const activeMatch = activeIndex === null ? null : matches[activeIndex] ?? null;

    const jumpToMatchRef = React.useRef(params.jumpToMatch);
    jumpToMatchRef.current = params.jumpToMatch;
    // Typing reveals the first match; an unchanged active match (new messages, same query) stays put.
    const activeRouteMessageId = activeMatch?.routeMessageId ?? null;
    const occurrence = activeMatch?.occurrence;
    const activeRef = React.useRef(activeMatch);
    activeRef.current = activeMatch;
    React.useEffect(() => {
        if (activeRef.current) jumpToMatchRef.current(activeRef.current);
    }, [activeRouteMessageId, occurrence, normalizedQuery, selection]);

    const step = React.useCallback((delta: -1 | 1) => {
        if (activeIndex === null || matches.length === 0) return;
        const nextIndex = (activeIndex + delta + matches.length) % matches.length;
        const next = matches[nextIndex];
        if (!next) return;
        // Stepping always reveals, even onto the same message after the reader scrolled away.
        setSelection({ query: normalizedQuery, routeMessageId: next.routeMessageId, occurrence: next.occurrence });
    }, [activeIndex, matches, normalizedQuery]);

    const goOlder = React.useCallback(() => step(-1), [step]);
    const goNewer = React.useCallback(() => step(1), [step]);

    const firstMatch = matches[0] ?? null;
    const restart = React.useCallback(() => {
        if (firstMatch) setSelection({ query: normalizedQuery, routeMessageId: firstMatch.routeMessageId, occurrence: 0 });
    }, [firstMatch, normalizedQuery]);

    return { total: matches.length, activeIndex, activeMatch, counts, goOlder, goNewer, restart };
}
