import * as React from 'react';
import { Text } from 'react-native';
import { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import { renderScreen } from '@/dev/testkit';

import { ReorderableList, type ReorderableListProps } from './ReorderableList';

// The worklets runtime is native; hand UI-thread callbacks straight back to JS.
vi.mock('react-native-worklets', () => ({
    scheduleOnRN: <TArgs extends unknown[]>(fn: (...args: TArgs) => unknown, ...args: TArgs) => { fn(...args); },
}));

type Row = { id: string };
const ROW_HEIGHT = 40;

describe('ReorderableList', () => {
    it('puts the rows back when a dragged order is not applied', async () => {
        const onReorderIds = vi.fn(() => 'unknown' as const);
        let redraw = () => {};
        function Harness() {
            const [draw, setDraw] = React.useState(0);
            redraw = () => setDraw((count) => count + 1);
            // A fresh renderItem re-renders every row, so each one recomputes its transform.
            const renderItem: ReorderableListProps<Row>['renderItem'] = ({ item, renderDragHandle }) => (
                <>
                    <Text>{`${item.id}:${draw}`}</Text>
                    {renderDragHandle({ testID: `drag:${item.id}`, children: <Text>≡</Text> })}
                </>
            );
            // The owner keeps its order: the reorder is reported as unconfirmed and never lands.
            return <ReorderableList items={[{ id: 'a' }, { id: 'b' }]} renderItem={renderItem} onReorderIds={onReorderIds} />;
        }
        const screen = await renderScreen(<Harness />);
        act(() => {
            for (const node of screen.root.findAll((candidate) => typeof candidate.props.onLayout === 'function')) {
                node.props.onLayout({ nativeEvent: { layout: { height: ROW_HEIGHT } } });
            }
        });
        const pan = screen.root.findAll((node) => String(node.type) === 'GestureDetector')
            .map((node) => node.props.gesture)[1] as { __handlers: Record<string, (...args: unknown[]) => void> };

        // Drag "b" above "a" and let go.
        await act(async () => {
            pan.__handlers.onStart!({ translationY: 0 });
            pan.__handlers.onUpdate!({ translationY: -ROW_HEIGHT - 10 });
            pan.__handlers.onEnd!({ translationY: -ROW_HEIGHT - 10 }, true);
        });
        expect(onReorderIds).toHaveBeenCalledWith(['b', 'a']);
        await act(async () => { redraw(); });

        const offsets = screen.root.findAll((node) => String(node.type) === 'Animated.View')
            .map((node) => (node.props.style as { transform: Array<{ translateY?: number }> }).transform[0]!.translateY);
        expect(offsets).toEqual([0, 0]);
    });
});
