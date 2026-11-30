import type { Message } from '@/sync/domains/messages/messageTypes';
import {
    compareTranscriptMessagesOldestFirst,
    type TranscriptOrderFields,
} from '@/sync/domains/messages/transcriptOrdering';

export type MarkdownUserInputPromptTranscriptState = Readonly<{
    latestPrompt: TranscriptOrderFields | null;
    latestUserResponse: TranscriptOrderFields | null;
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

export function messageHasMarkdownUserInputPrompt(message: Message | null | undefined): boolean {
    return message?.kind === 'agent-text'
        && message.isThinking !== true
        && typeof message.text === 'string'
        && hasMarkdownUserInputPrompt(message.text);
}

export function isUserInputResponseMessage(message: Message | null | undefined): boolean {
    return message?.kind === 'user-text';
}

export function transcriptOrderPositionFromMessage(message: Message): TranscriptOrderFields {
    return {
        id: message.id,
        seq: message.seq ?? null,
        createdAt: message.createdAt,
        transcriptBlockIndex: message.transcriptBlockIndex ?? null,
    };
}

export function newerTranscriptOrderPosition(
    current: TranscriptOrderFields | null,
    next: TranscriptOrderFields,
): TranscriptOrderFields {
    if (!current || compareTranscriptMessagesOldestFirst(next, current) > 0) return next;
    return current;
}

export function deriveMarkdownUserInputPromptTranscriptState(
    latestPrompt: TranscriptOrderFields | null,
    latestUserResponse: TranscriptOrderFields | null,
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
    let latestPrompt: TranscriptOrderFields | null = null;
    let latestUserResponse: TranscriptOrderFields | null = null;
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
