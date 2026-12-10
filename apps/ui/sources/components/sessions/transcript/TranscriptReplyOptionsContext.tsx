import * as React from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

import { splitMarkdownRenderSegments } from '@/components/markdown/rendering/splitMarkdownRenderSegments';
import type { Message } from '@/sync/domains/messages/messageTypes';
import {
    loadDismissedReplyOptions,
    saveDismissedReplyOptions,
    type ReplyOptionsDismissal,
} from '@/sync/domains/state/persistence';
import { storage } from '@/sync/domains/state/storage';
import { useTranscriptRowLayoutMutation } from './measurement/TranscriptRowLayoutMutationContext';

// `message.id` is reallocated on every transcript load, so a saved dismissal is keyed by server identity.
function replyOptionsKey(message: Message): string {
    const identity = message.realID ?? message.localId ?? message.createdAt;
    return `${identity}:${message.transcriptBlockIndex ?? 0}`;
}

function createReplyOptionsStore(sessionId: string) {
    return createStore<{
        dismissals: ReadonlyMap<string, ReplyOptionsDismissal>;
        dismiss: (pressed: Message) => void;
    }>((set) => ({
        dismissals: new Map(Object.entries(loadDismissedReplyOptions(sessionId))),
        dismiss: (pressed) => {
            const transcript = storage.getState().sessionMessages[sessionId];
            set((state) => {
                const dismissals = new Map(state.dismissals);
                for (const id of transcript?.messageIdsOldestFirst ?? []) {
                    const message = transcript?.messagesById[id];
                    if (message?.kind !== 'agent-text' || !message.text.includes('<option>')) continue;
                    const key = replyOptionsKey(message);
                    if (dismissals.has(key)) continue;
                    const segments = splitMarkdownRenderSegments({ markdown: message.text, streamingMode: 'static' });
                    if (segments.some((segment) => segment.type === 'special-block'
                        && segment.blocks.some((block) => block.type === 'options'))) {
                        dismissals.set(key, 'hidden');
                    }
                }
                dismissals.set(replyOptionsKey(pressed), 'recorded');
                saveDismissedReplyOptions(sessionId, Object.fromEntries(dismissals));
                return { dismissals };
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
    // A message rendered outside the transcript provider still reads and saves the same record.
    const standaloneStore = React.useMemo(
        () => (sharedStore ? null : createReplyOptionsStore(sessionId)),
        [sessionId, sharedStore],
    );
    const store = (sharedStore ?? standaloneStore)!;
    const dismissal = useStore(store, (state) => state.dismissals.get(replyOptionsKey(message)));
    const notifyLayoutMutation = useTranscriptRowLayoutMutation();
    const dismiss = React.useCallback(() => {
        notifyLayoutMutation({ reason: 'collapse', sourceId: message.id });
        store.getState().dismiss(message);
    }, [message, notifyLayoutMutation, store]);
    return { dismissal, dismiss };
}
