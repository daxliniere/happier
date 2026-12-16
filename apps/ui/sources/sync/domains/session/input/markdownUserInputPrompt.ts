import { GFM, parser } from '@lezer/markdown';
import type { Message } from '@/sync/domains/messages/messageTypes';
import { compareTranscriptMessagesOldestFirst } from '@/sync/domains/messages/transcriptOrdering';
import { readMarkdownOption } from '@/utils/markdown/readMarkdownOption';
import type { ReplyOptionsPosition } from './replyOptionsDismissal';

const markdownBlockParser = parser.configure(GFM);

export type MarkdownUserInputPromptTranscriptState = Readonly<{
    latestPrompt: ReplyOptionsPosition | null;
    latestUserResponse: ReplyOptionsPosition | null;
    pending: boolean;
    promptCreatedAt: number | null;
}>;

type CodeFenceMarker = '`' | '~';

type OpeningCodeFence = Readonly<{
    marker: CodeFenceMarker;
    length: number;
}>;

function parseOpeningCodeFence(line: string): OpeningCodeFence | null {
    const match = line.match(/^( {0,3})(`{3,}|~{3,})(.*)$/);
    if (!match) return null;
    const fence = match[2];
    const marker = fence[0] as CodeFenceMarker;
    const infoString = match[3].trim();
    if (marker === '`' && infoString.includes('`')) return null;
    return { marker, length: fence.length };
}

function isClosingCodeFence(line: string, openingFence: OpeningCodeFence): boolean {
    const match = line.match(/^( {0,3})(`{3,}|~{3,})[ \t]*$/);
    if (!match) return false;
    const fence = match[2];
    return fence[0] === openingFence.marker && fence.length >= openingFence.length;
}

function readIndentedOptionCodeBlockRanges(markdown: string): Array<Readonly<{ from: number; to: number }>> {
    if (!/^(?: {4,}| {0,3}\t+)[ \t]*<option>/m.test(markdown)) return [];

    const ranges: Array<Readonly<{ from: number; to: number }>> = [];
    markdownBlockParser.parse(markdown).iterate({
        enter(node) {
            if (node.name === 'CodeBlock' || node.name === 'FencedCode') {
                ranges.push({ from: node.from, to: node.to });
            }
        },
    });
    return ranges;
}

/** True when committed markdown contains at least one interactive option line outside code blocks. */
export function hasMarkdownUserInputPrompt(markdown: string): boolean {
    return markdownUserInputPromptOptionTitles(markdown).length > 0;
}

export function markdownUserInputPromptOptionTitles(markdown: string): string[] {
    if (!markdown.includes('<option>')) return [];
    let openFence: OpeningCodeFence | null = null;
    let lineStart = 0;
    const titles: string[] = [];
    const indentedOptionCodeBlockRanges = readIndentedOptionCodeBlockRanges(markdown);
    for (const line of markdown.split('\n')) {
        const nextLineStart = lineStart + line.length + 1;
        if (openFence) {
            if (isClosingCodeFence(line, openFence)) openFence = null;
            lineStart = nextLineStart;
            continue;
        }
        const openingFence = parseOpeningCodeFence(line);
        if (openingFence) {
            openFence = openingFence;
            lineStart = nextLineStart;
            continue;
        }
        const optionTitle = readMarkdownOption(line);
        if (optionTitle !== null) {
            const optionStart = lineStart + line.indexOf('<option>');
            const isIndentedCode = indentedOptionCodeBlockRanges.some(({ from, to }) => optionStart >= from && optionStart < to);
            if (!isIndentedCode) titles.push(optionTitle);
        }
        lineStart = nextLineStart;
    }
    return titles;
}

export function messageHasMarkdownUserInputPrompt(message: Message | null | undefined): boolean {
    return message?.kind === 'agent-text'
        && message.isThinking !== true
        && typeof message.text === 'string'
        && hasMarkdownUserInputPrompt(message.text);
}

export function isUserInputResponseMessage(message: Message | null | undefined): boolean {
    return message?.kind === 'user-text';
}

export function transcriptOrderPositionFromMessage(message: Message): ReplyOptionsPosition {
    const optionTitles = message.kind === 'agent-text'
        && message.isThinking !== true
        && typeof message.text === 'string'
        ? markdownUserInputPromptOptionTitles(message.text)
        : [];
    return {
        id: message.id,
        realID: message.realID,
        localId: message.localId,
        seq: message.seq ?? null,
        createdAt: message.createdAt,
        transcriptBlockIndex: message.transcriptBlockIndex ?? null,
        optionTitles,
    };
}

export function newerTranscriptOrderPosition(
    current: ReplyOptionsPosition | null,
    next: ReplyOptionsPosition,
): ReplyOptionsPosition {
    if (!current || compareTranscriptMessagesOldestFirst(next, current) >= 0) return next;
    return current;
}

export function deriveMarkdownUserInputPromptTranscriptState(
    latestPrompt: ReplyOptionsPosition | null,
    latestUserResponse: ReplyOptionsPosition | null,
): MarkdownUserInputPromptTranscriptState {
    const pending = latestPrompt !== null
        && (
            latestUserResponse === null
            || compareTranscriptMessagesOldestFirst(latestPrompt, latestUserResponse) > 0
        );
    return {
        latestPrompt,
        latestUserResponse,
        pending,
        promptCreatedAt: pending ? latestPrompt.createdAt : null,
    };
}

export function scanMarkdownUserInputPromptTranscriptState(
    messages: ReadonlyArray<Message> | null | undefined,
): MarkdownUserInputPromptTranscriptState {
    let latestPrompt: ReplyOptionsPosition | null = null;
    let latestUserResponse: ReplyOptionsPosition | null = null;
    for (const message of messages ?? []) {
        const position = transcriptOrderPositionFromMessage(message);
        if (position.optionTitles && position.optionTitles.length > 0) {
            latestPrompt = newerTranscriptOrderPosition(latestPrompt, position);
        }
        if (isUserInputResponseMessage(message)) {
            latestUserResponse = newerTranscriptOrderPosition(latestUserResponse, position);
        }
    }
    return deriveMarkdownUserInputPromptTranscriptState(latestPrompt, latestUserResponse);
}
