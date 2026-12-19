import { parseMarkdown, type MarkdownSpan } from '@/components/markdown/parseMarkdown';
import { buildMessageRouteId } from '@/sync/domains/messages/messageRouteIds';
import type { Message } from '@/sync/domains/messages/messageTypes';

import {
    resolveTranscriptMessageRole,
    resolveTranscriptMessageText,
} from '../navigation/buildTranscriptNavigationLoadedMessages';
import type { TranscriptJumpTargetRole } from '../viewport/jump/transcriptJumpTargetTypes';

/** One occurrence, with the identity the transcript jump needs to reveal its message. */
export type TranscriptFindMatch = Readonly<{
    occurrence: number;
    start: number;
    text: string;
    messageId: string;
    routeMessageId: string;
    seq: number;
    transcriptBlockIndex: number | null;
    role: TranscriptJumpTargetRole;
}>;

// Searchable text per message object. Message objects are replaced when they change,
// so a streaming transcript only recomputes the rows that actually moved.
const searchableTextByMessage = new WeakMap<Message, string>();

function collectToolSearchText(message: Extract<Message, { kind: 'tool-call' }>): string {
    const parts: string[] = [message.tool.name];
    if (message.tool.description) parts.push(message.tool.description);
    const input: unknown = message.tool.input;
    if (input && typeof input === 'object') {
        for (const value of Object.values(input)) {
            if (typeof value === 'string') parts.push(value);
        }
    }
    return parts.join('\n');
}

function spanText(spans: MarkdownSpan[]): string {
    return spans.map(span => span.text).join('');
}

// Unmounted rows have no DOM. Use the transcript parser so formatting and link destinations
// don't shift occurrence numbers relative to the text the reader sees.
export function readableMarkdown(source: string): string {
    if (!source || !/[*`[~#|]/.test(source)) return source;
    return parseMarkdown(source).map(block => {
        switch (block.type) {
            case 'header':
            case 'text': return spanText(block.content);
            case 'list':
            case 'numbered-list': return block.items.map(item => spanText(item.spans)).join('\n');
            case 'code-block':
            case 'mermaid': return block.content;
            case 'options': return block.items.join('\n');
            case 'table': return [...block.headers, ...block.rows.flat()].join('\n');
            case 'horizontal-rule': return '';
        }
    }).join('\n');
}

function readSearchableText(message: Message): string {
    const cached = searchableTextByMessage.get(message);
    if (cached !== undefined) return cached;
    const text = message.kind === 'tool-call'
        ? collectToolSearchText(message)
        : readableMarkdown(resolveTranscriptMessageText(message) ?? '');
    searchableTextByMessage.set(message, text);
    return text;
}

// Match against the original string: case conversion can change UTF-16 offsets.
export function transcriptFindPattern(query: string): RegExp {
    return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
}

export function findTranscriptMessageMatches(params: Readonly<{
    messageIdsOldestFirst: readonly string[];
    messagesById: Readonly<Record<string, Message>>;
    query: string;
}>): TranscriptFindMatch[] {
    const needle = params.query.trim();
    if (needle.length === 0) return [];

    const matches: TranscriptFindMatch[] = [];
    const pattern = transcriptFindPattern(needle);
    for (const messageId of params.messageIdsOldestFirst) {
        const message = params.messagesById[messageId];
        // A message without a seq is not yet committed and cannot be a jump target.
        if (!message || typeof message.seq !== 'number' || !Number.isFinite(message.seq)) continue;
        const text = readSearchableText(message);
        let hit = pattern.exec(text);
        if (!hit) continue;
        const routeMessageId = buildMessageRouteId(message);
        let occurrence = 0;
        while (hit) {
            matches.push({
                messageId, routeMessageId, text, occurrence, start: hit.index,
                seq: Math.trunc(message.seq),
                transcriptBlockIndex: typeof message.transcriptBlockIndex === 'number' ? message.transcriptBlockIndex : null,
                role: resolveTranscriptMessageRole(message),
            });
            occurrence++;
            hit = pattern.exec(text);
        }
    }
    return matches;
}
