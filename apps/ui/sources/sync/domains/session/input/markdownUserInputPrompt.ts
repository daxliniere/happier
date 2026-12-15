import type { Message } from '@/sync/domains/messages/messageTypes';
import { compareTranscriptMessagesOldestFirst } from '@/sync/domains/messages/transcriptOrdering';
import type { ReplyOptionsPosition } from './replyOptionsDismissal';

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

/** True when committed markdown contains at least one interactive option line outside fenced code. */
export function hasMarkdownUserInputPrompt(markdown: string): boolean {
    if (!markdown.includes('<option>')) return false;
    let openFence: OpeningCodeFence | null = null;
    for (const line of markdown.split('\n')) {
        if (openFence) {
            if (isClosingCodeFence(line, openFence)) openFence = null;
            continue;
        }
        const openingFence = parseOpeningCodeFence(line);
        if (openingFence) {
            openFence = openingFence;
            continue;
        }
        if (/^<option>(.*?)<\/option>$/.test(line.trim())) return true;
    }
    return false;
}

export function markdownUserInputPromptOptionTitles(markdown: string): string[] {
    if (!markdown.includes('<option>')) return [];
    let openFence: OpeningCodeFence | null = null;
    const titles: string[] = [];
    for (const line of markdown.split('\n')) {
        if (openFence) {
            if (isClosingCodeFence(line, openFence)) openFence = null;
            continue;
        }
        const openingFence = parseOpeningCodeFence(line);
        if (openingFence) {
            openFence = openingFence;
            continue;
        }
        const option = line.trim().match(/^<option>(.*?)<\/option>$/);
        if (option) titles.push(option[1]!);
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
    return {
        id: message.id,
        realID: message.realID,
        localId: message.localId,
        seq: message.seq ?? null,
        createdAt: message.createdAt,
        transcriptBlockIndex: message.transcriptBlockIndex ?? null,
        optionTitles: messageHasMarkdownUserInputPrompt(message) && message.kind === 'agent-text'
            ? markdownUserInputPromptOptionTitles(message.text)
            : [],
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
        if (messageHasMarkdownUserInputPrompt(message)) {
            latestPrompt = newerTranscriptOrderPosition(latestPrompt, position);
        }
        if (isUserInputResponseMessage(message)) {
            latestUserResponse = newerTranscriptOrderPosition(latestUserResponse, position);
        }
    }
    return deriveMarkdownUserInputPromptTranscriptState(latestPrompt, latestUserResponse);
}
