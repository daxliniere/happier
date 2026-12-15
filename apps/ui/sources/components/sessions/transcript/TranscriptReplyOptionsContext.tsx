import * as React from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

import { splitMarkdownRenderSegments } from '@/components/markdown/rendering/splitMarkdownRenderSegments';
import type { Message } from '@/sync/domains/messages/messageTypes';
import {
    encodeHiddenReplyOption,
    encodeReplyOptionsSequenceExempt,
    indexReplyOptionsDismissals,
    readReplyOptionsDismissalState,
    replyOptionsKey,
    type ReplyOptionsDismissalIndex,
} from '@/sync/domains/session/input/replyOptionsDismissal';
import { storage } from '@/sync/domains/state/storage';
import type { Metadata } from '@/sync/domains/state/storageTypes';
import { readStreamSegmentMetaV1 } from '@/sync/reducer/helpers/streamSegmentMeta';
import { sync } from '@/sync/sync';
import { useTranscriptRowLayoutMutation } from './measurement/TranscriptRowLayoutMutationContext';

type Dismissals = NonNullable<Metadata['dismissedReplyOptionsV1']>;
type PresentedReplyOptions = Readonly<{
    message: Message;
    titles: readonly string[];
    usesTranscriptSequence: boolean;
    isStreaming: boolean;
}>;
type PresentedReplyOptionsByKey = ReadonlyMap<string, PresentedReplyOptions>;

function mergeDismissals(base: Dismissals | undefined, added: Dismissals): Dismissals {
    return {
        v: 1,
        throughSeq: Math.max(base?.throughSeq ?? 0, added.throughSeq),
        notedKeys: [...new Set([...(base?.notedKeys ?? []), ...added.notedKeys])],
        hiddenKeys: [...new Set([...(base?.hiddenKeys ?? []), ...(added.hiddenKeys ?? [])])],
    };
}

function indexDismissals(saved: Dismissals | undefined, pending: Dismissals | undefined): ReplyOptionsDismissalIndex {
    return indexReplyOptionsDismissals(pending ? mergeDismissals(saved, pending) : saved);
}

function readOptionTitles(markdown: string, streamingMode: 'static' | 'streaming'): string[] {
    return splitMarkdownRenderSegments({ markdown, streamingMode }).flatMap((segment) => segment.type === 'special-block'
        ? segment.blocks.flatMap((block) => block.type === 'options' ? block.items : [])
        : []);
}

function sweepReplyOptions(
    sessionId: string,
    presentedOptionsByKey: PresentedReplyOptionsByKey,
    existingThroughSeq: number,
): Pick<Dismissals, 'throughSeq' | 'hiddenKeys'> {
    const transcript = storage.getState().sessionMessages[sessionId];
    let throughSeq = 0;
    const hiddenKeys: string[] = [];
    const emptyStreamingRows: Array<{ key: string; seq: number }> = [];
    const visitedKeys = new Set<string>();
    const record = (
        message: Message,
        key: string,
        titles: readonly string[],
        usesTranscriptSequence: boolean,
        isStreaming: boolean,
    ) => {
        if (titles.length === 0) {
            if (usesTranscriptSequence && isStreaming && message.seq != null) {
                emptyStreamingRows.push({ key, seq: message.seq });
            }
            return;
        }
        hiddenKeys.push(...titles.map((title) => encodeHiddenReplyOption(key, title)));
        if (!usesTranscriptSequence) return;
        if (message.seq == null) {
            hiddenKeys.push(key);
        } else {
            throughSeq = Math.max(throughSeq, message.seq);
        }
    };
    for (const id of transcript?.messageIdsOldestFirst ?? []) {
        const message = transcript?.messagesById[id];
        if (!message || message.kind !== 'agent-text') continue;
        const key = replyOptionsKey(message);
        const presented = presentedOptionsByKey.get(key);
        const streamMeta = readStreamSegmentMetaV1(message.meta);
        // Offscreen rows lack a presentation snapshot; match MessageView's unknown-state handling.
        const isStreaming = presented?.isStreaming
            ?? (
                streamMeta?.segmentKind === 'assistant'
                && (streamMeta.segmentState === 'streaming' || streamMeta.segmentState === null)
            );
        const titles = presented?.titles ?? (isStreaming ? [] : readOptionTitles(message.text, 'static'));
        visitedKeys.add(key);
        record(
            message,
            key,
            titles,
            presented?.usesTranscriptSequence ?? true,
            isStreaming,
        );
    }
    for (const [key, presented] of presentedOptionsByKey) {
        if (visitedKeys.has(key)) continue;
        record(
            presented.message,
            key,
            presented.titles,
            presented.usesTranscriptSequence,
            presented.isStreaming,
        );
    }
    hiddenKeys.push(...emptyStreamingRows
        .filter(({ seq }) => seq <= Math.max(throughSeq, existingThroughSeq))
        .map(({ key }) => encodeReplyOptionsSequenceExempt(key)));
    return { throughSeq, hiddenKeys };
}

// Holds a dismissal from the press until the server copy of the session metadata carries it.
function createReplyOptionsStore(sessionId: string) {
    type PendingOperation = Readonly<{ id: number; value: Dismissals }>;
    type StoreState = {
        pending: readonly PendingOperation[];
        aggregate: Dismissals | undefined;
        saved: Dismissals | undefined;
        dismissalIndex: ReplyOptionsDismissalIndex;
        setPresentedOptions: (
            key: string,
            message: Message,
            titles: readonly string[],
            usesTranscriptSequence: boolean,
            isStreaming: boolean,
        ) => void;
        clearPresentedOptions: (key: string) => void;
        dismiss: (pressed: Message) => void;
        acknowledge: (saved: Dismissals | undefined) => void;
    };
    let nextOperationId = 0;
    const presentedOptionsByKey = new Map<string, PresentedReplyOptions>();
    const saved = storage.getState().sessions[sessionId]?.metadata?.dismissedReplyOptionsV1;
    const store = createStore<StoreState>((set, get) => ({
        pending: [],
        aggregate: undefined,
        saved,
        dismissalIndex: indexDismissals(saved, undefined),
        setPresentedOptions: (key, message, titles, usesTranscriptSequence, isStreaming) => {
            const previous = presentedOptionsByKey.get(key);
            if (
                previous?.message === message
                && previous.usesTranscriptSequence === usesTranscriptSequence
                && previous.isStreaming === isStreaming
                && previous.titles.length === titles.length
                && previous.titles.every((title, index) => title === titles[index])
            ) {
                return;
            }
            presentedOptionsByKey.set(key, { message, titles, usesTranscriptSequence, isStreaming });
        },
        clearPresentedOptions: (key) => {
            presentedOptionsByKey.delete(key);
        },
        dismiss: (pressed) => {
            const id = ++nextOperationId;
            const existingThroughSeq = Math.max(
                storage.getState().sessions[sessionId]?.metadata?.dismissedReplyOptionsV1?.throughSeq ?? 0,
                get().saved?.throughSeq ?? 0,
                get().aggregate?.throughSeq ?? 0,
            );
            const added: Dismissals = {
                v: 1,
                ...sweepReplyOptions(sessionId, presentedOptionsByKey, existingThroughSeq),
                notedKeys: [replyOptionsKey(pressed)],
            };
            set((state) => {
                const aggregate = mergeDismissals(state.aggregate, added);
                return {
                    pending: [...state.pending, { id, value: added }],
                    aggregate,
                    dismissalIndex: indexDismissals(state.saved, aggregate),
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
                        dismissalIndex: indexDismissals(state.saved, aggregate),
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
                if (pending.length === state.pending.length && state.saved === saved) return state;
                const aggregate = pending.reduce<Dismissals | undefined>(
                    (current, entry) => mergeDismissals(current, entry.value),
                    undefined,
                );
                return {
                    pending,
                    aggregate,
                    saved,
                    dismissalIndex: indexDismissals(saved, aggregate),
                };
            });
        },
    }));
    return store;
}

type ReplyOptionsStore = ReturnType<typeof createReplyOptionsStore>;
type ReplyOptionsContextValue = Readonly<{
    sessionId: string;
    store: ReplyOptionsStore;
}>;
const ReplyOptionsContext = React.createContext<ReplyOptionsContextValue | null>(null);

export function TranscriptReplyOptionsProvider({ sessionId, children }: React.PropsWithChildren<{ sessionId: string }>) {
    const store = React.useMemo(() => createReplyOptionsStore(sessionId), [sessionId]);
    const savedMetadata = storage((state) => state.sessions[sessionId]?.metadata?.dismissedReplyOptionsV1);
    React.useLayoutEffect(() => {
        store.getState().acknowledge(savedMetadata);
    }, [savedMetadata, store]);
    const contextValue = React.useMemo(() => ({ sessionId, store }), [sessionId, store]);
    return <ReplyOptionsContext.Provider value={contextValue}>{children}</ReplyOptionsContext.Provider>;
}

export function useTranscriptReplyOptions(
    sessionId: string,
    message: Message,
    presentedMarkdown?: string,
    presentedStreaming?: boolean,
) {
    const sharedContext = React.useContext(ReplyOptionsContext);
    const standaloneStore = React.useMemo(
        () => (sharedContext ? null : createReplyOptionsStore(sessionId)),
        [sessionId, sharedContext],
    );
    const store = (sharedContext?.store ?? standaloneStore)!;
    const dismissalSessionId = sharedContext?.sessionId ?? sessionId;
    const dismissalIndex = useStore(store, (state) => state.dismissalIndex);
    const savedMetadata = storage((state) => state.sessions[dismissalSessionId]?.metadata?.dismissedReplyOptionsV1);
    React.useLayoutEffect(() => {
        if (!sharedContext) store.getState().acknowledge(savedMetadata);
    }, [savedMetadata, sharedContext, store]);
    const messageKind = message.kind;
    const messageText = message.kind === 'agent-text' ? message.text : '';
    const optionTitles = React.useMemo(() => (
        messageKind === 'agent-text' && messageText.includes('<option>')
            ? readOptionTitles(messageText, 'static')
            : []
    ), [messageKind, messageText]);
    const messageWithOptions = React.useMemo(
        () => ({ ...message, optionTitles }),
        [message, optionTitles],
    );
    // Fork-origin rows share the open transcript's dismissal metadata but keep their own seq axis.
    const usesTranscriptSequence = sharedContext == null || sharedContext.sessionId === sessionId;
    const messageForDismissal = React.useMemo(
        () => usesTranscriptSequence ? messageWithOptions : { ...messageWithOptions, seq: null },
        [messageWithOptions, usesTranscriptSequence],
    );
    const presentationText = presentedMarkdown ?? messageText;
    const presentedOptionTitles = React.useMemo(
        () => messageKind === 'agent-text' ? readOptionTitles(presentationText, presentedStreaming ? 'streaming' : 'static') : [],
        [messageKind, presentationText, presentedStreaming],
    );
    const presentationKey = replyOptionsKey(message);
    React.useLayoutEffect(() => {
        const state = store.getState();
        if (messageKind !== 'agent-text') {
            state.clearPresentedOptions(presentationKey);
            return;
        }
        state.setPresentedOptions(
            presentationKey,
            message,
            presentedOptionTitles,
            usesTranscriptSequence,
            presentedStreaming === true,
        );
        return () => store.getState().clearPresentedOptions(presentationKey);
    }, [message, messageKind, presentedOptionTitles, presentedStreaming, presentationKey, store, usesTranscriptSequence]);
    const dismissalState = React.useMemo(
        () => readReplyOptionsDismissalState(dismissalIndex, messageForDismissal),
        [dismissalIndex, messageForDismissal],
    );
    const { dismissal, hideAllOptions, hiddenOptionTitles } = dismissalState;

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
