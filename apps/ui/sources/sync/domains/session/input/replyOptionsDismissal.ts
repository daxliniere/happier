import type { Message } from '@/sync/domains/messages/messageTypes';
import type { TranscriptOrderFields } from '@/sync/domains/messages/transcriptOrdering';
import type { Metadata } from '@/sync/domains/state/storageTypes';

export type ReplyOptionsPosition = TranscriptOrderFields & Pick<Message, 'realID' | 'localId'>;

// `message.id` is reallocated on every transcript load, so a saved dismissal is keyed by server identity.
export function replyOptionsKey(message: ReplyOptionsPosition): string {
    const identity = message.realID ?? message.localId ?? message.createdAt;
    return `${identity}:${message.transcriptBlockIndex ?? 0}`;
}

export function readReplyOptionsDismissal(
    dismissals: Metadata['dismissedReplyOptionsV1'],
    message: ReplyOptionsPosition,
): 'hidden' | 'recorded' | undefined {
    if (!dismissals) return undefined;
    const key = replyOptionsKey(message);
    if (dismissals.notedKeys.includes(key)) return 'recorded';
    const swept = message.seq == null
        ? dismissals.hiddenKeys?.includes(key) === true
        : message.seq <= dismissals.throughSeq;
    return swept ? 'hidden' : undefined;
}
