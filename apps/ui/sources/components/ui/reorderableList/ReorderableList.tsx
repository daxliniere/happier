import * as React from 'react';
import { Platform, ScrollView, View } from 'react-native';
import Animated, {
    useAnimatedStyle,
    useDerivedValue,
    useFrameCallback,
    useSharedValue,
    withSpring,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';

import { createDragHapticsSession, type DragHapticsOutcome } from '@/components/ui/treeDragDrop/createDragHapticsSession';

import {
    findTargetIndexAtCenterY,
    moveIdToIndex,
    resolveRowDragDisplacementPx,
    resolveRowOffsetPx,
    resolveRowsTotalHeightPx,
} from './reorderableListGeometry';

export type ReorderableListProps<Item extends { id: string }> = Readonly<{
    items: ReadonlyArray<Item>;
    longPressMs?: number;
    scrollRef?: React.RefObject<ScrollView | null>;
    onScrollToOffset?: ((y: number) => void) | null;
    viewportHeightPx?: number | null;
    scrollOffsetY?: number | null;
    edgeScroll?: Readonly<{
        offsetY: SharedValue<number>;
        contentHeight: SharedValue<number>;
    }>;
    onReorderIds?: ((ids: string[]) => DragHapticsOutcome | void | Promise<DragHapticsOutcome | void>) | null;
    renderItem: (args: {
        item: Item;
        index: number;
        isDragging: boolean;
        renderDragHandle: (args: Readonly<{ children: React.ReactNode; testID?: string; accessibilityLabel?: string }>) => React.ReactNode;
    }) => React.ReactNode;
}>;

function clamp(value: number, min: number, max: number): number {
    'worklet';
    return Math.max(min, Math.min(max, value));
}

/**
 * The queued messages, reorderable by long-press drag.
 *
 * M1 (2026-08-10) — the rows are in NORMAL FLOW and the block is sized by them. They used to be
 * `position: 'absolute'` inside an `Animated.View` whose height was a shared value recomputed from
 * a per-row height map, with an estimate substituted for any row that had not laid out yet. Three
 * owners of one height, in sequence: the block painted a seed height, then the estimate, then the
 * measurement — a 20.25 -> 92.25 -> 68.25 triple paint on ~2 sends in 12, each step of which is an
 * MVCP scroll adjust in the transcript above it (every observed adjust equalled the block's own
 * height delta, 7/7). Flow layout has ONE owner — the rows — and it is right on the first frame.
 *
 * A drag no longer changes that: the dragged row and the rows it displaces move by TRANSFORM, which
 * carries no layout, so the block's height is the same during a drag as outside one and no row ever
 * needs an estimated height.
 */
export function ReorderableList<Item extends { id: string }>(props: ReorderableListProps<Item>) {
    const longPressMs = typeof props.longPressMs === 'number' && Number.isFinite(props.longPressMs) ? Math.max(0, Math.trunc(props.longPressMs)) : 200;

    // The order the rows are RENDERED in (React children, i.e. flow position). It is a PLAIN value
    // captured by the rows' worklets, not a shared value, because it changes in the same commit as
    // the flow slots it describes: a shared value assigned from an effect would still hold the
    // previous order on the frame that paints the new one, so every row would paint one frame at
    // its full drag displacement on top of its new slot — the double paint this component exists
    // to avoid, moved to the handover.
    // Keyed by content: callers rebuild equal item arrays on every render, and a new `flowIds`
    // rebuilds every row's gesture, which makes the gesture handler drop a press in progress.
    const flowKey = JSON.stringify(props.items.map((m) => m.id));
    const flowIds = React.useMemo(() => JSON.parse(flowKey) as string[], [flowKey]);
    // The order the in-progress drag has moved them into. Equal to the flow order except during a
    // drag and during the round trip that persists its result, and written from the UI thread.
    const orderedIdsSv = useSharedValue<string[]>(props.items.map((m) => m.id));
    const heightsSv = useSharedValue<Record<string, number>>({});
    const measuredHeights = React.useRef<Record<string, number>>({});
    const activeIdSv = useSharedValue<string | null>(null);
    const dragY = useSharedValue(0);
    const startDragY = useSharedValue(0);
    const startScrollOffsetY = useSharedValue(0);
    const scrollOffsetYSv = useSharedValue(0);
    const viewportHeightSv = useSharedValue(0);
    const recordRowHeight = React.useCallback((id: string, height: number) => {
        if (!Number.isFinite(height) || height <= 0 || measuredHeights.current[id] === height) return;
        // Layout events can arrive together on Android. Compose their writes on JS rather
        // than reading back a UI-thread value that might still contain the previous batch.
        measuredHeights.current = { ...measuredHeights.current, [id]: height };
        heightsSv.value = measuredHeights.current;
    }, [heightsSv]);

    // Bumped when a drag's reorder call has returned. The items then hold whatever the owner
    // applied, so re-syncing to them keeps an applied order and puts back one that did not land.
    const [settledDrags, setSettledDrags] = React.useState(0);
    const onDragSettled = React.useCallback(() => setSettledDrags((count) => count + 1), []);
    React.useEffect(() => {
        orderedIdsSv.value = flowIds;
    }, [flowIds, orderedIdsSv, settledDrags]);

    React.useEffect(() => {
        if (typeof props.scrollOffsetY === 'number' && Number.isFinite(props.scrollOffsetY)) {
            scrollOffsetYSv.value = Math.max(0, Math.trunc(props.scrollOffsetY));
        }
    }, [props.scrollOffsetY, scrollOffsetYSv]);

    React.useEffect(() => {
        if (typeof props.viewportHeightPx === 'number' && Number.isFinite(props.viewportHeightPx)) {
            viewportHeightSv.value = Math.max(0, Math.trunc(props.viewportHeightPx));
        }
    }, [props.viewportHeightPx, viewportHeightSv]);

    const scrollToOffset = React.useCallback((y: number) => {
        const value = Math.max(0, y);
        if (props.onScrollToOffset) {
            props.onScrollToOffset(value);
            return;
        }
        props.scrollRef?.current?.scrollTo({ y: value, animated: false });
    }, [props.onScrollToOffset, props.scrollRef]);
    const measureViewport = React.useCallback((onMeasure: (top: number, height: number) => void) => {
        props.scrollRef?.current?.getNativeScrollRef()?.measureInWindow((_x, top, _width, height) => onMeasure(top, height));
    }, [props.scrollRef]);

    return (
        <View>
            {props.items.map((item, index) => (
                <ReorderableRow
                    key={item.id}
                    item={item}
                    index={index}
                    longPressMs={longPressMs}
                    flowIds={flowIds}
                    orderedIdsSv={orderedIdsSv}
                    heightsSv={heightsSv}
                    recordRowHeight={recordRowHeight}
                    activeIdSv={activeIdSv}
                    dragY={dragY}
                    startDragY={startDragY}
                    scrollOffsetYSv={scrollOffsetYSv}
                    startScrollOffsetY={startScrollOffsetY}
                    viewportHeightSv={viewportHeightSv}
                    edgeScroll={props.edgeScroll}
                    measureViewport={measureViewport}
                    scrollToOffset={scrollToOffset}
                    onReorderIds={props.onReorderIds}
                    onDragSettled={onDragSettled}
                    renderItem={props.renderItem}
                />
            ))}
        </View>
    );
}

type SharedValue<T> = ReturnType<typeof useSharedValue<T>>;

function ReorderableRowComponent<Item extends { id: string }>(props: {
    item: Item;
    index: number;
    longPressMs: number;
    flowIds: ReadonlyArray<string>;
    orderedIdsSv: SharedValue<string[]>;
    heightsSv: SharedValue<Record<string, number>>;
    recordRowHeight: (id: string, height: number) => void;
    activeIdSv: SharedValue<string | null>;
    dragY: SharedValue<number>;
    startDragY: SharedValue<number>;
    scrollOffsetYSv: SharedValue<number>;
    startScrollOffsetY: SharedValue<number>;
    viewportHeightSv: SharedValue<number>;
    edgeScroll: ReorderableListProps<Item>['edgeScroll'];
    measureViewport: (onMeasure: (top: number, height: number) => void) => void;
    scrollToOffset: (y: number) => void;
    onReorderIds?: ReorderableListProps<Item>['onReorderIds'];
    onDragSettled: () => void;
    renderItem: ReorderableListProps<Item>['renderItem'];
}) {
    const messageId = props.item.id;
    const { edgeScroll, measureViewport, scrollToOffset } = props;
    const initialOrderSv = useSharedValue<string[]>([]);
    const pointerYSv = useSharedValue<number | null>(null);
    const initialPointerYSv = useSharedValue<number | null>(null);
    const translationYSv = useSharedValue(0);
    const scrollViewportSv = useSharedValue<{ top: number; height: number } | null>(null);
    const hapticsRef = React.useRef<ReturnType<typeof createDragHapticsSession> | null>(null);
    const initialIdsRef = React.useRef<ReadonlyArray<string>>([]);
    // Read when a drag ends, so a caller's fresh callback does not rebuild the gesture mid-press.
    const onReorderIdsRef = React.useRef(props.onReorderIds);
    onReorderIdsRef.current = props.onReorderIds;
    const updateDragDestination = React.useCallback((index: number) => {
        hapticsRef.current?.updateDestination(String(index));
    }, []);
    const updateDragPosition = React.useCallback(() => {
        'worklet';
        const offsetY = edgeScroll?.offsetY.value ?? props.scrollOffsetYSv.value;
        props.dragY.value = props.startDragY.value + translationYSv.value + offsetY - props.startScrollOffsetY.value;
        const heights = props.heightsSv.value;
        const initialOrder = initialOrderSv.value;
        const centerY = props.dragY.value + (heights[messageId] ?? 0) / 2;
        // Judge the drop against the original row midpoints. Using the already displaced
        // rows can make the same finger position alternate between adjacent slots.
        const targetIndex = findTargetIndexAtCenterY(initialOrder, heights, centerY, messageId);
        if (props.orderedIdsSv.value[targetIndex] !== messageId) {
            props.orderedIdsSv.value = moveIdToIndex(initialOrder, messageId, targetIndex);
            scheduleOnRN(updateDragDestination, targetIndex);
        }
        return centerY;
    }, [edgeScroll, initialOrderSv, messageId, props.dragY, props.heightsSv, props.orderedIdsSv, props.scrollOffsetYSv,
        props.startDragY, props.startScrollOffsetY, translationYSv, updateDragDestination]);
    const autoScrollFrame = useFrameCallback(React.useCallback((frame) => {
        'worklet';
        if (!edgeScroll || props.activeIdSv.value !== messageId) return;
        updateDragPosition();
        const viewport = scrollViewportSv.value;
        const pointerY = pointerYSv.value;
        if (!viewport || pointerY === null) return;
        const localY = pointerY - viewport.top;
        const edgeSize = Math.min(44, viewport.height / 2);
        const towardTop = clamp((edgeSize - localY) / edgeSize, 0, 1);
        const towardBottom = clamp((localY - (viewport.height - edgeSize)) / edgeSize, 0, 1);
        const step = (towardBottom - towardTop) * Math.min(frame.timeSincePreviousFrame ?? 0, 32) * 0.8;
        if (step === 0) return;
        const offset = edgeScroll.offsetY.value;
        const next = clamp(offset + step, 0, Math.max(0, edgeScroll.contentHeight.value - viewport.height));
        if (next !== offset) scheduleOnRN(scrollToOffset, next);
    }, [edgeScroll, messageId, pointerYSv, props.activeIdSv, scrollToOffset, scrollViewportSv, updateDragPosition]), false);
    const beginDrag = React.useCallback((ids: string[], index: number, measureForScroll = false) => {
        hapticsRef.current?.cancel();
        initialIdsRef.current = ids;
        const haptics = createDragHapticsSession(String(index));
        hapticsRef.current = haptics;
        if (!edgeScroll || !measureForScroll) return;
        measureViewport((top, height) => {
            if (hapticsRef.current !== haptics || !Number.isFinite(top) || !Number.isFinite(height) || height <= 0) return;
            scrollViewportSv.value = { top, height };
            autoScrollFrame.setActive(true);
        });
    }, [autoScrollFrame, edgeScroll, measureViewport, scrollViewportSv]);
    const cancelDrag = React.useCallback(() => {
        autoScrollFrame.setActive(false);
        hapticsRef.current?.cancel();
        hapticsRef.current = null;
    }, [autoScrollFrame]);
    const finishDrag = React.useCallback(async (ids: string[]) => {
        autoScrollFrame.setActive(false);
        const haptics = hapticsRef.current;
        hapticsRef.current = null;
        if (!haptics) return;
        if (ids.length === initialIdsRef.current.length && ids.every((id, index) => id === initialIdsRef.current[index])) {
            haptics.finish('unchanged');
            return;
        }
        try {
            haptics.finish(await onReorderIdsRef.current?.(ids) ?? 'unknown');
        } catch {
            console.warn('List reorder result could not be confirmed.');
            haptics.finish('unknown');
        } finally {
            props.onDragSettled();
        }
    }, [autoScrollFrame, props.onDragSettled]);
    React.useEffect(() => cancelDrag, [cancelDrag]);

    const translateY = useDerivedValue(() => {
        const heights = props.heightsSv.value;
        const flowOffset = resolveRowOffsetPx(props.flowIds, heights, messageId);
        // `dragY` is a content-space position (it is what the drop target is computed from), so the
        // dragged row's transform is that position relative to the slot it still occupies in flow.
        if (props.activeIdSv.value === messageId) return props.dragY.value - flowOffset;
        const displacementPx = resolveRowDragDisplacementPx({
            flowIds: props.flowIds,
            orderedIds: props.orderedIdsSv.value,
            heights,
            id: messageId,
        });
        // Zero means the rendered order already IS the drag order — the state the queue is in
        // whenever no drag is running, and the state it returns to when the reorder is persisted and
        // the rows re-render in their new positions. Snapping there is what keeps that handover
        // still: springing a transform toward 0 while its flow slot moves by the same amount
        // underneath would paint the motion twice.
        if (displacementPx === 0) return 0;
        return withSpring(displacementPx);
    });

    const animatedStyle = useAnimatedStyle(() => {
        const isDragging = props.activeIdSv.value === messageId;
        return {
            transform: [{ translateY: translateY.value }, { scale: isDragging ? 1.02 : 1 }],
            zIndex: isDragging ? 1000 : 0,
        };
    });

    const pan = React.useMemo(() => {
        return Gesture.Pan()
            .activateAfterLongPress(props.longPressMs)
            .onStart((event) => {
                'worklet';
                const heights = props.heightsSv.value;
                const order = props.flowIds;
                if (props.activeIdSv.value !== null || order.some((id) => !(heights[id]! > 0))) return;
                props.activeIdSv.value = messageId;
                initialOrderSv.value = order.slice();
                props.orderedIdsSv.value = initialOrderSv.value;
                props.startDragY.value = resolveRowOffsetPx(order, heights, messageId);
                props.dragY.value = props.startDragY.value;
                props.startScrollOffsetY.value = edgeScroll?.offsetY.value ?? props.scrollOffsetYSv.value;
                pointerYSv.value = Number.isFinite(event?.absoluteY) ? event.absoluteY : null;
                initialPointerYSv.value = pointerYSv.value === null ? null : pointerYSv.value - event.translationY;
                translationYSv.value = 0;
                scrollViewportSv.value = null;
                scheduleOnRN(beginDrag, order.slice(), order.indexOf(messageId), true);
            })
            .onUpdate((e) => {
                'worklet';
                if (props.activeIdSv.value !== messageId) return;
                const startY = initialPointerYSv.value;
                pointerYSv.value = Number.isFinite(e.absoluteY) ? e.absoluteY : null;
                translationYSv.value = edgeScroll && startY !== null && pointerYSv.value !== null
                    ? pointerYSv.value - startY
                    : e.translationY;
                const centerY = updateDragPosition();
                const viewportHeightPx = props.viewportHeightSv.value;
                if (!edgeScroll && viewportHeightPx > 0) {
                    const maxScroll = Math.max(0, resolveRowsTotalHeightPx(initialOrderSv.value, props.heightsSv.value) - viewportHeightPx);
                    const localY = centerY - props.scrollOffsetYSv.value;
                    const edgeThreshold = 44;
                    const step = 14;
                    if (localY < edgeThreshold) {
                        const nextScroll = clamp(props.scrollOffsetYSv.value - step, 0, maxScroll);
                        if (nextScroll !== props.scrollOffsetYSv.value) {
                            props.scrollOffsetYSv.value = nextScroll;
                            scheduleOnRN(props.scrollToOffset, nextScroll);
                        }
                    } else if (localY > viewportHeightPx - edgeThreshold) {
                        const nextScroll = clamp(props.scrollOffsetYSv.value + step, 0, maxScroll);
                        if (nextScroll !== props.scrollOffsetYSv.value) {
                            props.scrollOffsetYSv.value = nextScroll;
                            scheduleOnRN(props.scrollToOffset, nextScroll);
                        }
                    }
                }
            })
            .onEnd((event, success) => {
                'worklet';
                if (props.activeIdSv.value !== messageId) return;
                const startY = initialPointerYSv.value;
                if (edgeScroll && startY !== null && Number.isFinite(event?.absoluteY)) {
                    translationYSv.value = event.absoluteY - startY;
                }
                if (success !== false) updateDragPosition();
                const ids = props.orderedIdsSv.value.slice();
                if (success === false) props.orderedIdsSv.value = initialOrderSv.value;
                props.activeIdSv.value = null;
                if (success !== false) scheduleOnRN(finishDrag, ids);
            })
            .onFinalize((_event, success) => {
                'worklet';
                if (props.activeIdSv.value === messageId) {
                    if (success === false) props.orderedIdsSv.value = initialOrderSv.value;
                    props.activeIdSv.value = null;
                }
                scheduleOnRN(cancelDrag);
            });
    }, [
        messageId,
        initialOrderSv,
        initialPointerYSv,
        pointerYSv,
        translationYSv,
        scrollViewportSv,
        edgeScroll,
        beginDrag,
        updateDragPosition,
        finishDrag,
        cancelDrag,
        props.activeIdSv,
        props.dragY,
        props.flowIds,
        props.heightsSv,
        props.longPressMs,
        props.orderedIdsSv,
        props.scrollOffsetYSv,
        props.scrollToOffset,
        props.startDragY,
        props.startScrollOffsetY,
        props.viewportHeightSv,
    ]);

    const moveBy = React.useCallback((delta: number) => {
        const ids = props.flowIds;
        const index = ids.indexOf(messageId);
        const destination = Math.max(0, Math.min(ids.length - 1, index + delta));
        if (destination === index || index < 0) return;
        beginDrag([...ids], index);
        void finishDrag(moveIdToIndex(ids, messageId, destination));
    }, [messageId, props.flowIds, beginDrag, finishDrag]);

    const renderDragHandle = React.useCallback((args: Readonly<{ children: React.ReactNode; testID?: string; accessibilityLabel?: string }>) => {
        return (
            <GestureDetector gesture={pan} touchAction="none">
                <View
                    testID={args.testID}
                    accessible
                    accessibilityRole="adjustable"
                    accessibilityLabel={args.accessibilityLabel}
                    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                    onAccessibilityAction={(event) => {
                        if (event.nativeEvent.actionName === 'increment') moveBy(1);
                        if (event.nativeEvent.actionName === 'decrement') moveBy(-1);
                    }}
                    {...(Platform.OS === 'web' ? {
                        tabIndex: 0 as const,
                        onKeyDown: (event: { key: string; preventDefault: () => void; stopPropagation: () => void }) => {
                            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                            event.preventDefault();
                            event.stopPropagation();
                            moveBy(event.key === 'ArrowUp' ? -1 : 1);
                        },
                    } : {})}
                >
                    {args.children}
                </View>
            </GestureDetector>
        );
    }, [pan, moveBy]);

    const isDragging = false;

    return (
        <Animated.View style={animatedStyle}>
            <View
                onLayout={(e) => {
                    const h = e.nativeEvent.layout.height;
                    // Recorded as measured: this height decides drop targets and the auto-scroll
                    // bound, never a painted position, so the `Math.ceil` that used to quantise it
                    // (when it WAS the row's absolute offset) has nothing left to protect.
                    props.recordRowHeight(messageId, h);
                }}
            >
                {props.renderItem({
                    item: props.item,
                    index: props.index,
                    isDragging,
                    renderDragHandle,
                })}
            </View>
        </Animated.View>
    );
}

const ReorderableRow = React.memo(ReorderableRowComponent) as typeof ReorderableRowComponent;
