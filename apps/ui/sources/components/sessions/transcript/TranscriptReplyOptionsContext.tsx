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
        hiddenKeys: [...new Set([...(base?.hiddenKeys ?? []), ...(added.hiddenKeys ?? [])])],
    };
}

function readDismissal(dismissals: Dismissals | undefined, message: Message): 'hidden' | 'recorded' | undefined {
    if (!dismissals) return undefined;
    const key = replyOptionsKey(message);
    if (dismissals.notedKeys.includes(key)) return 'recorded';
    const swept = message.seq === undefined
        ? dismissals.hiddenKeys?.includes(key) === true
        : message.seq <= dismissals.throughSeq;
    return swept ? 'hidden' : undefined;
}

/** Everything dismissible in the loaded transcript at the moment of the press. */
function sweepReplyOptions(sessionId: string): { throughSeq: number; hiddenKeys: string[] } {
    const transcript = storage.getState().sessionMessages[sessionId];
    let throughSeq = 0;
    const hiddenKeys: string[] = [];
    for (const id of transcript?.messageIdsOldestFirst ?? []) {
        const message = transcript?.messagesById[id];
        if (message?.kind !== 'agent-text' || !message.text.includes('<option>')) continue;
        const segments = splitMarkdownRenderSegments({ markdown: message.text, streamingMode: 'static' });
        if (!segments.some((segment) => segment.type === 'special-block'
            && segment.blocks.some((block) => block.type === 'options'))) continue;
        if (message.seq === undefined) {
            hiddenKeys.push(replyOptionsKey(message));
        } else {
            throughSeq = Math.max(throughSeq, message.seq);
        }
    }
    return { throughSeq, hiddenKeys };
}

// Holds a dismissal from the press until the server copy of the session metadata carries it.
function createReplyOptionsStore(sessionId: string) {
    return createStore<{
        pending: readonly Dismissals[];
        dismiss: (pressed: Message) => void;
    }>((set) => ({
        pending: [],
        dismiss: (pressed) => {
            const added: Dismissals = {
                v: 1,
                ...sweepReplyOptions(sessionId),
                notedKeys: [replyOptionsKey(pressed)],
            };
            set((state) => ({ pending: [...state.pending, added] }));
            void sync.patchSessionMetadataWithRetry(sessionId, (metadata) => ({
                ...metadata,
                dismissedReplyOptionsV1: mergeDismissals(metadata.dismissedReplyOptionsV1, added),
            })).catch((error: unknown) => {
                // Show the buttons again rather than present an unsaved dismissal as saved.
                console.error('Failed to save dismissed reply options', error);
                set((state) => ({ pending: state.pending.filter((entry) => entry !== added) }));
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
    const pending = useStore(store, (state) => readDismissal(
        state.pending.reduce<Dismissals | undefined>(mergeDismissals, undefined),
        message,
    ));
    const saved = storage((state) => readDismissal(state.sessions[sessionId]?.metadata?.dismissedReplyOptionsV1, message));
    const dismissal = saved === 'recorded' || pending === 'recorded' ? 'recorded' as const : saved ?? pending;

    // Every row that loses its buttons must drop its reserved height, whether the press was here, on
    // another row or on another device, so this follows the rendered state rather than the press.
    const notifyLayoutMutation = useTranscriptRowLayoutMutation();
    const notifyRef = React.useRef(notifyLayoutMutation);
    notifyRef.current = notifyLayoutMutation;
    const lostOptions = dismissal !== undefined && message.kind === 'agent-text' && message.text.includes('<option>');
    React.useLayoutEffect(() => {
        if (lostOptions) notifyRef.current({ reason: 'collapse', sourceId: message.id });
    }, [lostOptions, message.id]);

    const dismiss = React.useCallback(() => {
        store.getState().dismiss(message);
    }, [message, store]);
    return { dismissal, dismiss };
}
