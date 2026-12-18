/**
 * `jumpToTop` loads every older page, then lands on the first row. A second press, a genuine user
 * scroll or a session change abandons the load without landing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-test-renderer';

import { flushHookEffects, renderHook } from '@/dev/testkit';
import { getStorage } from '@/sync/domains/state/storage';
import { sync } from '@/sync/sync';
import type { WebTranscriptScrollMetrics } from '@/components/sessions/transcript/webTranscriptScrollMetrics';

import type { ScrollableChatListRef } from '../../transcriptScrollableListTypes';
import { useTranscriptJumpHost } from './useTranscriptJumpHost';

vi.mock('@/sync/sync', () => ({
    sync: {
        loadOlderMessages: vi.fn(async () => ({ status: 'no_more' })),
        loadOlderMessagesForkAware: vi.fn(async () => ({ status: 'no_more' })),
        loadTargetWindowMessages: vi.fn(),
    },
}));

type JumpHostDeps = Parameters<typeof useTranscriptJumpHost>[0];

function createRef<T>(current: T): { current: T } {
    return { current };
}

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((nextResolve) => {
        resolve = nextResolve;
    });
    return { promise, resolve };
}

function createStableMembers() {
    return {
        activeTargetWindowTargetRef: createRef(null),
        applyExplicitJumpTakeoverApplyEffects: vi.fn(),
        beginExplicitJumpWriteBarrier: vi.fn(),
        canonicalWindowedItemsRef: createRef<Array<Record<string, unknown> & { id: string }>>([]),
        commitBottomFollowModeState: vi.fn(),
        commitExplicitReturnToLiveTailState: vi.fn(),
        commitJumpToBottomDistanceForVisibility: vi.fn(),
        commitScrollPinState: vi.fn(),
        currentSessionIdRef: createRef('s1'),
        emitViewportChange: vi.fn(() => true),
        endExplicitJumpWriteBarrier: vi.fn(),
        executeViewportCommand: vi.fn(() => true),
        executeViewportCommandWithAnimation: vi.fn(() => true),
        hasMoreOlderRef: createRef<boolean | null>(true),
        observeOlderLoadResult: () => {},
        handleNativeRestoreIndexFailure: vi.fn(() => false),
        invalidateViewportAnchorCapture: vi.fn(),
        itemsRef: createRef([]),
        isTranscriptJumpTargetInRenderedWindow: vi.fn(() => true),
        isPinnedRef: createRef(true),
        lastNativeRestoreIndexCommandRef: createRef(null),
        lastPinOffsetForIntentRef: createRef<number | null>(null),
        lastRouteJumpProtectionClearingWebMovementAtMsRef: createRef(Number.NEGATIVE_INFINITY),
        lastScrollOffsetForIntentRef: createRef<number | null>(null),
        lifecycleHost: {
            armNativeExplicitJumpConfirmation: vi.fn(),
            clearNativeExplicitJumpConfirmation: vi.fn(),
            planExplicitJumpTakeover: vi.fn(() => ({
                explicitJumpTakeoverEffects: [],
                state: { bottomFollowState: { dragSession: null, mode: 'following' } },
            })),
        },
        listContentHeightRef: createRef(1000),
        listRef: createRef<ScrollableChatListRef | null>(null),
        messagesById: {},
        onViewportChangeRef: createRef(undefined),
        onRouteJumpSettled: vi.fn(),
        pendingJumpSeqViewportPromotionRef:
            createRef<JumpHostDeps['pendingJumpSeqViewportPromotionRef']['current']>(null),
        pinThresholdPx: 72,
        pinThresholdPxRef: createRef(72),
        pinToBottom: vi.fn(() => true),
        promotedJumpSeqViewportProtectionRef:
            createRef<JumpHostDeps['promotedJumpSeqViewportProtectionRef']['current']>(null),
        readCurrentNativeDistanceFromBottom:
            vi.fn<JumpHostDeps['readCurrentNativeDistanceFromBottom']>(() => null),
        rendererKind: 'legendList',
        resolveJumpToSeqIndexForCommandRef: createRef(() => null),
        resolveSeqForMessageId: vi.fn(() => null),
        resolveSyncLoadOlderOptions: vi.fn(() => undefined),
        resolveTargetWindowItemSeq: vi.fn(() => null),
        resolveViewportCommand: vi.fn((input: unknown) => input),
        resolveWebScrollMetrics: vi.fn<() => WebTranscriptScrollMetrics | null>(() => null),
        scrollPinRef: createRef({ isPinned: true, lastActivityKey: null, newActivityCount: 0 }),
        stampViewportAnchorForEmit: vi.fn((anchor: unknown) => anchor ?? null),
        // ChatList holds this as a plain React ref, so it is a STABLE member —
        // a fresh ref object per render would be a fixture artifact, not the
        // deps-object churn this contract is about.
        transcriptNavigationRuntimeAnchorsRef: createRef([]),
        waitForNextVisualUpdate: vi.fn(() => Promise.resolve()),
        webDomObservation: {
            observeGenuineScrollMovement: vi.fn(() => ({
                isGenuineUserMovement: false,
                upwardIntent: false,
            })),
        },
        wantsPinnedRef: createRef(true),
    };
}

function buildDeps(members: ReturnType<typeof createStableMembers>): JumpHostDeps {
    return {
        ...members,
        committedMessagesCount: 1,
        forkedTranscriptEnabled: false,
        isLoaded: true,
        jumpAnimateScroll: true,
        jumpEnabled: true,
        jumpMinNewCount: 1,
        jumpRevealOffsetThresholdPx: 72,
        jumpToBottomDistanceFromBottom: 0,
        jumpToSeq: null,
        listContentHeight: 1000,
        listData: [],
        listLayoutHeight: 500,
        onJumpLanded: undefined,
        platformOS: 'web',
        scrollPin: { isPinned: true, lastActivityKey: null, newActivityCount: 0 },
        sessionId: 's1',
        targetWindowHasMoreNewer: false,
        targetWindowHasNewerBeyondRenderedWindow: false,
        transcriptNavigationEntries: [],
        transcriptNavigationRenderedSources: [],
        usesNativeFlashListBottomMaintenance: false,
    } as unknown as JumpHostDeps;
}


type OlderResult = { loaded: number; hasMore: boolean; status: 'loaded' | 'no_more' | 'not_ready' | 'in_flight' };

function setup(loadOlder: (options?: unknown) => Promise<OlderResult | null>) {
    const members = createStableMembers();
    const rows = [{ id: 'a', seq: 7 }, { id: 'b', seq: 3 }, { id: 'c', seq: 9 }].map((row) => ({
        kind: 'message' as const,
        id: `row-${row.id}`,
        messageId: row.id,
        createdAt: row.seq,
        seq: row.seq,
    }));
    const seqByMessageId: Record<string, number> = { a: 7, b: 3, c: 9 };
    members.itemsRef.current = rows as never;
    members.canonicalWindowedItemsRef.current = rows as never;
    members.resolveSeqForMessageId = ((messageId: string) => seqByMessageId[messageId] ?? null) as never;
    members.resolveTargetWindowItemSeq = vi.fn((item: { seq?: number }) => item.seq ?? null) as never;
    const deps = {
        ...buildDeps(members),
        hasMoreOlder: true,
        loadOlder,
        listData: rows,
    } as JumpHostDeps;
    return { members, deps };
}

function landedSeqs(members: ReturnType<typeof createStableMembers>): number[] {
    // The landing may issue its command more than once (verify pass); distinct targets matter.
    return [...new Set(members.resolveViewportCommand.mock.calls
        .map(([input]) => input as { type?: string; seq?: number })
        .filter((input) => input.type === 'jump-to-seq')
        .map((input) => input.seq as number))];
}

describe('useTranscriptJumpHost jumpToTop', () => {
    it('loads every older page, then lands on the oldest loaded row', async () => {
        const pages: OlderResult[] = [
            { loaded: 50, hasMore: true, status: 'loaded' },
            { loaded: 50, hasMore: true, status: 'loaded' },
            { loaded: 5, hasMore: false, status: 'loaded' },
        ];
        const loadOlder = vi.fn(async () => pages.shift() ?? null);
        const { members, deps } = setup(loadOlder);
        const hook = await renderHook((next: JumpHostDeps) => useTranscriptJumpHost(next), { initialProps: deps });

        await act(async () => { await hook.getCurrent().jumpToTop(); });

        expect(loadOlder).toHaveBeenCalledTimes(3);
        expect(landedSeqs(members)).toEqual([3]);
        expect(hook.getCurrent().jumpToTopLoading).toBe(false);
        await hook.unmount();
    });

    it('a second press cancels the load and never lands', async () => {
        const second = (() => {
            let resolve!: (value: OlderResult) => void;
            const promise = new Promise<OlderResult>((r) => { resolve = r; });
            return { promise, resolve };
        })();
        const loadOlder = vi.fn()
            .mockResolvedValueOnce({ loaded: 50, hasMore: true, status: 'loaded' })
            .mockReturnValueOnce(second.promise);
        const { members, deps } = setup(loadOlder);
        const hook = await renderHook((next: JumpHostDeps) => useTranscriptJumpHost(next), { initialProps: deps });

        let firstPress!: Promise<void>;
        await act(async () => { firstPress = hook.getCurrent().jumpToTop(); await flushHookEffects(); });
        expect(hook.getCurrent().jumpToTopLoading).toBe(true);

        await act(async () => { await hook.getCurrent().jumpToTop(); });
        second.resolve({ loaded: 50, hasMore: true, status: 'loaded' });
        await act(async () => { await firstPress; });

        expect(loadOlder).toHaveBeenCalledTimes(2);
        expect(landedSeqs(members)).toEqual([]);
        expect(hook.getCurrent().jumpToTopLoading).toBe(false);
        await hook.unmount();
    });

    it('a genuine user scroll abandons the load', async () => {
        const second = (() => {
            let resolve!: (value: OlderResult) => void;
            const promise = new Promise<OlderResult>((r) => { resolve = r; });
            return { promise, resolve };
        })();
        const loadOlder = vi.fn()
            .mockResolvedValueOnce({ loaded: 50, hasMore: true, status: 'loaded' })
            .mockReturnValueOnce(second.promise);
        const { members, deps } = setup(loadOlder);
        const hook = await renderHook((next: JumpHostDeps) => useTranscriptJumpHost(next), { initialProps: deps });

        let press!: Promise<void>;
        await act(async () => { press = hook.getCurrent().jumpToTop(); await flushHookEffects(); });
        await act(async () => { hook.getCurrent().preemptExplicitJumpForUserTakeover(); });
        second.resolve({ loaded: 50, hasMore: false, status: 'loaded' });
        await act(async () => { await press; });

        expect(loadOlder).toHaveBeenCalledTimes(2);
        expect(landedSeqs(members)).toEqual([]);
        await hook.unmount();
    });

    it('stops without landing when the page loader is not ready', async () => {
        const loadOlder = vi.fn(async () => ({ loaded: 0, hasMore: true, status: 'not_ready' as const }));
        const { members, deps } = setup(loadOlder);
        const hook = await renderHook((next: JumpHostDeps) => useTranscriptJumpHost(next), { initialProps: deps });

        await act(async () => { await hook.getCurrent().jumpToTop(); });

        expect(landedSeqs(members)).toEqual([]);
        await hook.unmount();
    });
});

type MessageRow = ReturnType<typeof messageRow>;

function seedStoredMessages(seqs: readonly number[]) {
    getStorage().setState((state) => ({
        ...state,
        sessionMessages: {
            ...state.sessionMessages,
            s1: {
                ...(state.sessionMessages as Record<string, object>).s1,
                messagesById: Object.fromEntries(seqs.map((seq) => (
                    [`m${seq}`, { kind: seq % 2 === 1 ? 'user-text' : 'agent-text', id: `m${seq}`, seq }]
                ))),
            },
        },
    } as never));
}

function messageRow(seq: number) {
    return { kind: 'message' as const, id: `row-${seq}`, messageId: `m${seq}`, createdAt: seq, seq };
}

// Odd seqs below are user messages, even seqs are agent replies.
function setupUserMessageJump(params: Readonly<{
    loadedSeqs: readonly number[];
    orientation?: 'standard' | 'inverted';
    leadingGapRow?: boolean;
    visibleRange: { startIndex: number; endIndex: number };
    loadOlder?: (rows: { current: MessageRow[] }) => Promise<OlderResult>;
}>) {
    const members = createStableMembers();
    const items = createRef<MessageRow[]>(params.loadedSeqs.map(messageRow));
    members.itemsRef = items as never;
    members.messagesById = Object.fromEntries([1, 2, 3, 4, 5, 6].map((seq) => (
        [`m${seq}`, { kind: seq % 2 === 1 ? 'user-text' : 'agent-text', id: `m${seq}`, seq }]
    )));
    // The loader writes to the store; React commits rows to `itemsRef` later, so the store is the
    // fresher truth about what history is loaded.
    seedStoredMessages(params.loadedSeqs);
    members.resolveTargetWindowItemSeq = vi.fn((item: { seq?: number }) => item.seq ?? null) as never;
    // The landing resolves its target against the whole window, including pages loaded mid-press.
    Object.defineProperty(members.canonicalWindowedItemsRef, 'current', { get: () => items.current });
    members.resolveSeqForMessageId = ((messageId: string) => Number(messageId.slice(1))) as never;
    const oriented = params.orientation === 'inverted' ? [...items.current].reverse() : items.current;
    const listData = params.leadingGapRow ? [{ kind: 'window-gap', id: 'gap' }, ...oriented] : oriented;
    members.listRef.current = {
        readVisibleSourceIndexRange: () => params.visibleRange,
    } as unknown as ScrollableChatListRef;
    const loadOlder = vi.fn(async () => (
        params.loadOlder?.(items) ?? { loaded: 0, hasMore: false, status: 'no_more' as const }
    ));
    const deps = {
        ...buildDeps(members),
        hasMoreOlder: true,
        listData,
        listOrientation: params.orientation ?? 'standard',
        loadOlder,
    } as unknown as JumpHostDeps;
    return { members, deps, loadOlder };
}

async function pressJumpToMessage(deps: JumpHostDeps) {
    const hook = await renderHook((next: JumpHostDeps) => useTranscriptJumpHost(next), { initialProps: deps });
    await act(async () => { await hook.getCurrent().jumpToNextUserMessage(); });
    await hook.unmount();
}

describe('useTranscriptJumpHost jumpToNextUserMessage', () => {
    beforeEach(() => { vi.mocked(sync.loadTargetWindowMessages).mockClear(); });

    it('lands on the previous user message without loading history', async () => {
        const { members, deps, loadOlder } = setupUserMessageJump({
            loadedSeqs: [1, 2, 3, 4, 5, 6],
            visibleRange: { startIndex: 4, endIndex: 5 },
        });

        await pressJumpToMessage(deps);

        expect(landedSeqs(members)).toEqual([3]);
        expect(loadOlder).not.toHaveBeenCalled();
    });

    it('searches toward older messages on an inverted (newest-first) list', async () => {
        const { members, deps, loadOlder } = setupUserMessageJump({
            loadedSeqs: [1, 2, 3, 4, 5, 6],
            orientation: 'inverted',
            // Rendered order is 6..1, so this window shows seqs 6 and 5.
            visibleRange: { startIndex: 0, endIndex: 1 },
        });

        await pressJumpToMessage(deps);

        expect(landedSeqs(members)).toEqual([3]);
        expect(loadOlder).not.toHaveBeenCalled();
    });

    it('is not thrown off by a rendered row that the loaded items do not have', async () => {
        const { members, deps } = setupUserMessageJump({
            loadedSeqs: [1, 2, 3, 4, 5, 6],
            leadingGapRow: true,
            // The gap row shifts rendered indices by one: index 5 is seq 5.
            visibleRange: { startIndex: 5, endIndex: 6 },
        });

        await pressJumpToMessage(deps);

        expect(landedSeqs(members)).toEqual([3]);
    });

    it('pages older history only until a user message appears', async () => {
        const { members, deps, loadOlder } = setupUserMessageJump({
            loadedSeqs: [4, 5, 6],
            visibleRange: { startIndex: 0, endIndex: 2 },
            loadOlder: async (items) => {
                items.current = [messageRow(3), ...items.current];
                seedStoredMessages(items.current.map((row) => row.seq));
                return { loaded: 1, hasMore: true, status: 'loaded' };
            },
        });

        await pressJumpToMessage(deps);

        expect(loadOlder).toHaveBeenCalledTimes(1);
        expect(landedSeqs(members)).toEqual([3]);
    });

    it('sees a user message the store already holds before the rendered rows catch up', async () => {
        const { members, deps, loadOlder } = setupUserMessageJump({
            loadedSeqs: [4, 5, 6],
            visibleRange: { startIndex: 0, endIndex: 2 },
            loadOlder: (() => {
                let calls = 0;
                return async () => {
                    calls += 1;
                    if (calls > 1) return { loaded: 0, hasMore: false, status: 'no_more' as const };
                    // The page lands in the store at once; the committed rows have not changed yet.
                    seedStoredMessages([3, 4, 5, 6]);
                    return { loaded: 1, hasMore: true, status: 'loaded' as const };
                };
            })(),
        });

        await pressJumpToMessage(deps);

        // Stops after the one page, then brings the row in as a target window (the rail's path for
        // a row the renderer does not hold yet) rather than paging older history again.
        expect(loadOlder).toHaveBeenCalledTimes(1);
        expect(sync.loadTargetWindowMessages).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(vi.mocked(sync.loadTargetWindowMessages).mock.calls[0])).toContain('3');
    });
});
