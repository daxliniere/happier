import type { Message } from '@/sync/domains/messages/messageTypes';
import type { TranscriptOrderFields } from '@/sync/domains/messages/transcriptOrdering';
import type { Metadata } from '@/sync/domains/state/storageTypes';

export type ReplyOptionsPosition = TranscriptOrderFields & Pick<Message, 'realID' | 'localId'> & {
    optionTitles?: readonly string[];
};

export type ReplyOptionsDismissalState = Readonly<{
    dismissal: 'hidden' | 'recorded' | undefined;
    hideAllOptions: boolean;
    hiddenOptionTitles: ReadonlySet<string>;
}>;

export type ReplyOptionsDismissalIndex = Readonly<{
    throughSeq: number;
    notedKeys: ReadonlySet<string>;
    hiddenKeys: ReadonlySet<string>;
    hiddenOptionsByKey: ReadonlyMap<string, ReadonlySet<string>>;
    sequenceExemptKeys: ReadonlySet<string>;
}>;

const HIDDEN_OPTION_PREFIX = 'reply-options:v1:';
const SEQUENCE_EXEMPT_PREFIX = 'reply-options:v1:sequence-exempt:';

// `message.id` is reallocated on every transcript load, so a saved dismissal is keyed by server identity.
export function replyOptionsKey(message: ReplyOptionsPosition): string {
    const identity = message.realID ?? message.localId ?? message.createdAt;
    return `${identity}:${message.transcriptBlockIndex ?? 0}`;
}

export function encodeHiddenReplyOption(key: string, title: string): string {
    return `${HIDDEN_OPTION_PREFIX}${JSON.stringify([key, title])}`;
}

export function encodeReplyOptionsSequenceExempt(key: string): string {
    return `${SEQUENCE_EXEMPT_PREFIX}${JSON.stringify(key)}`;
}

export function indexReplyOptionsDismissals(
    dismissals: Metadata['dismissedReplyOptionsV1'] | undefined,
): ReplyOptionsDismissalIndex {
    const hiddenKeys = new Set<string>();
    const hiddenOptionsByKey = new Map<string, Set<string>>();
    const sequenceExemptKeys = new Set<string>();
    for (const entry of dismissals?.hiddenKeys ?? []) {
        if (entry.startsWith(SEQUENCE_EXEMPT_PREFIX)) {
            try {
                const key: unknown = JSON.parse(entry.slice(SEQUENCE_EXEMPT_PREFIX.length));
                if (typeof key === 'string') sequenceExemptKeys.add(key);
            } catch {
                // Ignore unknown or malformed future encodings.
            }
            continue;
        }
        if (!entry.startsWith(HIDDEN_OPTION_PREFIX)) {
            hiddenKeys.add(entry);
            continue;
        }
        try {
            const value: unknown = JSON.parse(entry.slice(HIDDEN_OPTION_PREFIX.length));
            if (Array.isArray(value) && typeof value[0] === 'string' && typeof value[1] === 'string') {
                const titles = hiddenOptionsByKey.get(value[0]) ?? new Set<string>();
                titles.add(value[1]);
                hiddenOptionsByKey.set(value[0], titles);
            }
        } catch {
            // Ignore unknown or malformed future encodings.
        }
    }
    return {
        throughSeq: dismissals?.throughSeq ?? 0,
        notedKeys: new Set(dismissals?.notedKeys ?? []),
        hiddenKeys,
        hiddenOptionsByKey,
        sequenceExemptKeys,
    };
}

export function readReplyOptionsDismissalState(
    dismissals: Metadata['dismissedReplyOptionsV1'] | ReplyOptionsDismissalIndex | undefined,
    message: ReplyOptionsPosition,
): ReplyOptionsDismissalState {
    if (!dismissals) {
        return { dismissal: undefined, hideAllOptions: false, hiddenOptionTitles: new Set() };
    }
    const index = Array.isArray(dismissals.notedKeys)
        ? indexReplyOptionsDismissals(dismissals as Metadata['dismissedReplyOptionsV1'])
        : dismissals as ReplyOptionsDismissalIndex;
    const key = replyOptionsKey(message);
    const recorded = index.notedKeys.has(key);
    const optionSnapshot = index.hiddenOptionsByKey.get(key);
    if (optionSnapshot) {
        const hiddenOptionTitles = new Set((message.optionTitles ?? []).filter((title) => optionSnapshot.has(title)));
        const allOptionsHidden = (message.optionTitles?.length ?? 0) > 0
            && hiddenOptionTitles.size === new Set(message.optionTitles).size;
        return {
            dismissal: recorded ? 'recorded' : allOptionsHidden ? 'hidden' : undefined,
            hideAllOptions: false,
            hiddenOptionTitles,
        };
    }
    const swept = message.seq == null
        ? index.hiddenKeys.has(key)
        : !index.sequenceExemptKeys.has(key) && message.seq <= index.throughSeq;
    return {
        dismissal: recorded ? 'recorded' : swept ? 'hidden' : undefined,
        hideAllOptions: recorded || swept,
        hiddenOptionTitles: new Set(),
    };
}
