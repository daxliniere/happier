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
        visitedKeys.add(key);
        record(
            message,
            key,
            presented?.titles ?? readOptionTitles(message.text, 'static'),
            presented?.usesTranscriptSequence ?? true,
            presented?.isStreaming ?? false,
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
        aggregateIndex: ReplyOptionsDismissalIndex | undefined;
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
    const store = createStore<StoreState>((set, get) => ({
        pending: [],
        aggregate: undefined,
        aggregateIndex: undefined,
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
    sessionId: string;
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
    const contextValue = React.useMemo(() => ({ sessionId, store, savedIndex }), [savedIndex, sessionId, store]);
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
    const pendingIndex = useStore(store, (state) => state.aggregateIndex);
    const savedMetadata = storage((state) => state.sessions[dismissalSessionId]?.metadata?.dismissedReplyOptionsV1);
    const localSavedIndex = React.useMemo(
        () => sharedContext?.savedIndex ?? indexReplyOptionsDismissals(savedMetadata),
        [savedMetadata, sharedContext],
    );
    const savedIndex = localSavedIndex;
    React.useEffect(() => {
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
    const { pending, saved } = React.useMemo(() => ({
        pending: readReplyOptionsDismissalState(pendingIndex, messageForDismissal),
        saved: readReplyOptionsDismissalState(savedIndex, messageForDismissal),
    }), [messageForDismissal, pendingIndex, savedIndex]);
    const dismissal = saved.dismissal === 'recorded' || pending.dismissal === 'recorded'
        ? 'recorded' as const
        : saved.dismissal ?? pending.dismissal;
    const hideAllOptions = saved.hideAllOptions || pending.hideAllOptions;
    const hiddenOptionTitles = React.useMemo(
        () => new Set([...saved.hiddenOptionTitles, ...pending.hiddenOptionTitles]),
        [pending.hiddenOptionTitles, saved.hiddenOptionTitles],
    );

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
