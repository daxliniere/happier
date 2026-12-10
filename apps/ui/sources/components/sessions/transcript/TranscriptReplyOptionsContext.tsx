import * as React from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

import { splitMarkdownRenderSegments } from '@/components/markdown/rendering/splitMarkdownRenderSegments';
import type { Message } from '@/sync/domains/messages/messageTypes';
import { storage } from '@/sync/domains/state/storage';
import type { Metadata } from '@/sync/domains/state/storageTypes';
import { sync } from '@/sync/sync';
import { useTranscriptRowLayoutMutation } from './measurement/TranscriptRowLayoutMutationContext';

type Dismissals = NonNullable<Metadata['dismissedReplyOptionsV1']>;

// `message.id` is reallocated on every transcript load, so a saved dismissal is keyed by server identity.
function replyOptionsKey(message: Message): string {
    const identity = message.realID ?? message.localId ?? message.createdAt;
    return `${identity}:${message.transcriptBlockIndex ?? 0}`;
}

function mergeDismissals(base: Dismissals | undefined, added: Dismissals): Dismissals {
    return {
        v: 1,
        throughSeq: Math.max(base?.throughSeq ?? 0, added.throughSeq),
        notedKeys: [...new Set([...(base?.notedKeys ?? []), ...added.notedKeys])],
    };
}

function readDismissal(dismissals: Dismissals | undefined, message: Message): 'hidden' | 'recorded' | undefined {
    if (!dismissals) return undefined;
    if (dismissals.notedKeys.includes(replyOptionsKey(message))) return 'recorded';
    return message.seq !== undefined && message.seq <= dismissals.throughSeq ? 'hidden' : undefined;
}

function latestReplyOptionsSeq(sessionId: string): number {
    const transcript = storage.getState().sessionMessages[sessionId];
    let latest = 0;
    for (const id of transcript?.messageIdsOldestFirst ?? []) {
        const message = transcript?.messagesById[id];
        if (message?.kind !== 'agent-text' || !message.text.includes('<option>') || (message.seq ?? 0) <= latest) continue;
        const segments = splitMarkdownRenderSegments({ markdown: message.text, streamingMode: 'static' });
        if (segments.some((segment) => segment.type === 'special-block'
            && segment.blocks.some((block) => block.type === 'options'))) {
            latest = message.seq ?? latest;
        }
    }
    return latest;
}

// Holds a dismissal from the press until the server copy of the session metadata carries it.
function createReplyOptionsStore(sessionId: string) {
    return createStore<{
        pending: Dismissals | undefined;
        dismiss: (pressed: Message) => void;
    }>((set) => ({
        pending: undefined,
        dismiss: (pressed) => {
            const added: Dismissals = {
                v: 1,
                throughSeq: latestReplyOptionsSeq(sessionId),
                notedKeys: [replyOptionsKey(pressed)],
            };
            set((state) => ({ pending: mergeDismissals(state.pending, added) }));
            void sync.patchSessionMetadataWithRetry(sessionId, (metadata) => ({
                ...metadata,
                dismissedReplyOptionsV1: mergeDismissals(metadata.dismissedReplyOptionsV1, added),
            })).catch((error: unknown) => {
                // Show the buttons again rather than present an unsaved dismissal as saved.
                console.error('Failed to save dismissed reply options', error);
                set({ pending: undefined });
            });
        },
    }));
}

const ReplyOptionsContext = React.createContext<ReturnType<typeof createReplyOptionsStore> | null>(null);

export function TranscriptReplyOptionsProvider({ sessionId, children }: React.PropsWithChildren<{ sessionId: string }>) {
    const store = React.useMemo(() => createReplyOptionsStore(sessionId), [sessionId]);
    return <ReplyOptionsContext.Provider value={store}>{children}</ReplyOptionsContext.Provider>;
}

export function useTranscriptReplyOptions(sessionId: string, message: Message) {
    const sharedStore = React.useContext(ReplyOptionsContext);
    const standaloneStore = React.useMemo(
        () => (sharedStore ? null : createReplyOptionsStore(sessionId)),
        [sessionId, sharedStore],
    );
    const store = (sharedStore ?? standaloneStore)!;
    const pending = useStore(store, (state) => readDismissal(state.pending, message));
    const saved = storage((state) => readDismissal(state.sessions[sessionId]?.metadata?.dismissedReplyOptionsV1, message));
    const notifyLayoutMutation = useTranscriptRowLayoutMutation();
    const dismiss = React.useCallback(() => {
        notifyLayoutMutation({ reason: 'collapse', sourceId: message.id });
        store.getState().dismiss(message);
    }, [message, notifyLayoutMutation, store]);
    return { dismissal: saved === 'recorded' || pending === 'recorded' ? 'recorded' as const : saved ?? pending, dismiss };
}
