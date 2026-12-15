import * as React from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

import { splitMarkdownRenderSegments } from '@/components/markdown/rendering/splitMarkdownRenderSegments';
import type { Message } from '@/sync/domains/messages/messageTypes';
import {
    encodeHiddenReplyOption,
    indexReplyOptionsDismissals,
    readReplyOptionsDismissalState,
    replyOptionsKey,
    type ReplyOptionsDismissalIndex,
} from '@/sync/domains/session/input/replyOptionsDismissal';
import { storage } from '@/sync/domains/state/storage';
import type { Metadata } from '@/sync/domains/state/storageTypes';
import { sync } from '@/sync/sync';
import { useTranscriptRowLayoutMutation } from './measurement/TranscriptRowLayoutMutationContext';

type Dismissals = NonNullable<Metadata['dismissedReplyOptionsV1']>;

function mergeDismissals(base: Dismissals | undefined, added: Dismissals): Dismissals {
    return {
        v: 1,
        throughSeq: Math.max(base?.throughSeq ?? 0, added.throughSeq),
        notedKeys: [...new Set([...(base?.notedKeys ?? []), ...added.notedKeys])],
        hiddenKeys: [...new Set([...(base?.hiddenKeys ?? []), ...(added.hiddenKeys ?? [])])],
    };
}

function sweepReplyOptions(sessionId: string): Pick<Dismissals, 'throughSeq' | 'hiddenKeys'> {
    const transcript = storage.getState().sessionMessages[sessionId];
    let throughSeq = 0;
    const hiddenKeys: string[] = [];
    for (const id of transcript?.messageIdsOldestFirst ?? []) {
        const message = transcript?.messagesById[id];
        if (message?.kind !== 'agent-text' || !message.text.includes('<option>')) continue;
        const segments = splitMarkdownRenderSegments({ markdown: message.text, streamingMode: 'static' });
        const titles = segments.flatMap((segment) => segment.type === 'special-block'
            ? segment.blocks.flatMap((block) => block.type === 'options' ? block.items : [])
            : []);
        if (titles.length === 0) continue;
        const key = replyOptionsKey(message);
        hiddenKeys.push(...titles.map((title) => encodeHiddenReplyOption(key, title)));
        if (message.seq == null) {
            hiddenKeys.push(key);
        } else {
            throughSeq = Math.max(throughSeq, message.seq);
        }
    }
    return { throughSeq, hiddenKeys };
}

// Holds a dismissal from the press until the server copy of the session metadata carries it.
function createReplyOptionsStore(sessionId: string) {
    type PendingOperation = Readonly<{ id: number; value: Dismissals }>;
    type StoreState = {
        pending: readonly PendingOperation[];
        aggregate: Dismissals | undefined;
        aggregateIndex: ReplyOptionsDismissalIndex | undefined;
        dismiss: (pressed: Message) => void;
        acknowledge: (saved: Dismissals | undefined) => void;
    };
    let nextOperationId = 0;
    const store = createStore<StoreState>((set) => ({
        pending: [],
        aggregate: undefined,
        aggregateIndex: undefined,
        dismiss: (pressed) => {
            const id = ++nextOperationId;
            const added: Dismissals = {
                v: 1,
                ...sweepReplyOptions(sessionId),
                notedKeys: [replyOptionsKey(pressed)],
            };
            set((state) => {
                const aggregate = mergeDismissals(state.aggregate, added);
                return {
                    pending: [...state.pending, { id, value: added }],
                    aggregate,
                    aggregateIndex: indexReplyOptionsDismissals(aggregate),
                };
            });
            void sync.patchSessionMetadataWithRetry(sessionId, (metadata) => ({
                ...metadata,
                dismissedReplyOptionsV1: mergeDismissals(metadata.dismissedReplyOptionsV1, added),
            })).catch((error: unknown) => {
                // Show the buttons again rather than present an unsaved dismissal as saved.
                console.error('Failed to save dismissed reply options', error);
                set((state) => {
                    const pending = state.pending.filter((entry) => entry.id !== id);
                    const aggregate = pending.reduce<Dismissals | undefined>(
                        (current, entry) => mergeDismissals(current, entry.value),
                        undefined,
                    );
                    return {
                        pending,
                        aggregate,
                        aggregateIndex: aggregate ? indexReplyOptionsDismissals(aggregate) : undefined,
                    };
                });
            });
        },
        acknowledge: (saved) => {
            set((state) => {
                const pending = state.pending.filter(({ value }) => (
                    !saved
                    || value.throughSeq > saved.throughSeq
                    || !value.notedKeys.every((key) => saved.notedKeys.includes(key))
                    || !(value.hiddenKeys ?? []).every((key) => saved.hiddenKeys?.includes(key))
                ));
                if (pending.length === state.pending.length) return state;
                const aggregate = pending.reduce<Dismissals | undefined>(
                    (current, entry) => mergeDismissals(current, entry.value),
                    undefined,
                );
                return {
                    pending,
                    aggregate,
                    aggregateIndex: aggregate ? indexReplyOptionsDismissals(aggregate) : undefined,
                };
            });
        },
    }));
    return store;
}

type ReplyOptionsStore = ReturnType<typeof createReplyOptionsStore>;
type ReplyOptionsContextValue = Readonly<{
    store: ReplyOptionsStore;
    savedIndex: ReplyOptionsDismissalIndex;
}>;
const ReplyOptionsContext = React.createContext<ReplyOptionsContextValue | null>(null);

export function TranscriptReplyOptionsProvider({ sessionId, children }: React.PropsWithChildren<{ sessionId: string }>) {
    const store = React.useMemo(() => createReplyOptionsStore(sessionId), [sessionId]);
    const savedMetadata = storage((state) => state.sessions[sessionId]?.metadata?.dismissedReplyOptionsV1);
    const savedIndex = React.useMemo(() => indexReplyOptionsDismissals(savedMetadata), [savedMetadata]);
    React.useEffect(() => {
        store.getState().acknowledge(savedMetadata);
    }, [savedMetadata, store]);
    const contextValue = React.useMemo(() => ({ store, savedIndex }), [savedIndex, store]);
    return <ReplyOptionsContext.Provider value={contextValue}>{children}</ReplyOptionsContext.Provider>;
}

export function useTranscriptReplyOptions(sessionId: string, message: Message) {
    const sharedContext = React.useContext(ReplyOptionsContext);
    const standaloneStore = React.useMemo(
        () => (sharedContext ? null : createReplyOptionsStore(sessionId)),
        [sessionId, sharedContext],
    );
    const store = (sharedContext?.store ?? standaloneStore)!;
    const pendingIndex = useStore(store, (state) => state.aggregateIndex);
    const savedMetadata = storage((state) => state.sessions[sessionId]?.metadata?.dismissedReplyOptionsV1);
    const localSavedIndex = React.useMemo(
        () => sharedContext?.savedIndex ?? indexReplyOptionsDismissals(savedMetadata),
        [savedMetadata, sharedContext],
    );
    const savedIndex = localSavedIndex;
    React.useEffect(() => {
        if (!sharedContext) store.getState().acknowledge(savedMetadata);
    }, [savedMetadata, sharedContext, store]);
    const optionTitles = React.useMemo(() => (
        message.kind === 'agent-text' && message.text.includes('<option>')
            ? splitMarkdownRenderSegments({ markdown: message.text, streamingMode: 'static' }).flatMap((segment) => segment.type === 'special-block'
                ? segment.blocks.flatMap((block) => block.type === 'options' ? block.items : [])
                : [])
            : []
    ), [message]);
    const messageWithOptions = { ...message, optionTitles };
    const pending = readReplyOptionsDismissalState(pendingIndex, messageWithOptions);
    const saved = readReplyOptionsDismissalState(savedIndex, messageWithOptions);
    const dismissal = saved.dismissal === 'recorded' || pending.dismissal === 'recorded'
        ? 'recorded' as const
        : saved.dismissal ?? pending.dismissal;
    const hideAllOptions = saved.hideAllOptions || pending.hideAllOptions;
    const hiddenOptionTitles = new Set([...saved.hiddenOptionTitles, ...pending.hiddenOptionTitles]);

    // Every row that loses its buttons must drop its reserved height, whether the press was here, on
    // another row or on another device, so this follows the rendered state rather than the press.
    const notifyLayoutMutation = useTranscriptRowLayoutMutation();
    const notifyRef = React.useRef(notifyLayoutMutation);
    notifyRef.current = notifyLayoutMutation;
    const lostOptions = hideAllOptions || hiddenOptionTitles.size > 0;
    React.useLayoutEffect(() => {
        if (lostOptions) notifyRef.current({ reason: 'collapse', sourceId: message.id });
    }, [lostOptions, message.id]);

    const dismiss = React.useCallback(() => {
        store.getState().dismiss(message);
    }, [message, store]);
    return { dismissal, hideAllOptions, hiddenOptionTitles, dismiss };
}
