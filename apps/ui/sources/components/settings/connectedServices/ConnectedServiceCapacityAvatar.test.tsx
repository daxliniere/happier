import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProviderUsageRing } from '@/components/sessions/usage/ProviderUsageRing';
import { TokenUsageRing } from '@/components/sessions/usage/TokenUsageRing';

import { ConnectedServiceCapacityAvatar } from './ConnectedServiceCapacityAvatar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-native-svg', () => ({
    Svg: (props: Record<string, unknown> & { children?: React.ReactNode }) =>
        React.createElement('Svg', props, props.children),
    Circle: (props: Record<string, unknown>) => React.createElement('Circle', props, null),
}));

function renderAvatar(element: React.ReactElement): ReactTestRenderer {
    let tree: ReactTestRenderer | null = null;
    act(() => {
        tree = create(element);
    });
    if (tree === null) throw new Error('ConnectedServiceCapacityAvatar did not mount');
    return tree;
}

function arcStrokes(tree: ReactTestRenderer): string[] {
    return tree.root.findAll((node) => String(node.type) === 'Circle').map((node) => String(node.props.stroke));
}

describe('ConnectedServiceCapacityAvatar', () => {
    it('colours each limit by its remaining usage, exactly like every other usage ring', () => {
        for (const remainingPct of [88, 53, 12]) {
            const avatar = renderAvatar(
                <ConnectedServiceCapacityAvatar rings={[{ meterId: 'limit-1', ratio: remainingPct / 100, tone: 'success' }]} centerLabel="x" />,
            );
            const ring = renderAvatar(
                <TokenUsageRing used={remainingPct} limit={100} remainingPct={remainingPct} label="x" value="x" />,
            );
            // [track, progress] for one limit: the progress arc colour must match.
            expect(arcStrokes(avatar)[1]).toBe(arcStrokes(ring)[1]);
        }
    });

    it('draws an exhausted limit as a full ring in the empty colour', () => {
        const avatar = renderAvatar(
            <ConnectedServiceCapacityAvatar rings={[{ meterId: 'limit-2', ratio: 0, tone: 'danger' }]} centerLabel="0" />,
        );
        const ring = renderAvatar(<TokenUsageRing used={0} limit={100} remainingPct={0} label="x" value="x" />);
        expect(arcStrokes(avatar)).toEqual(arcStrokes(ring));
        expect(arcStrokes(avatar)[0]).toBe(arcStrokes(avatar)[1]);
    });

    it('renders the center label and one concentric ring per limit (no brand glyph / dot)', () => {
        const tree = renderAvatar(
            <ConnectedServiceCapacityAvatar
                rings={[{ meterId: 'limit-3', ratio: 0.2, tone: 'danger' }, { meterId: 'limit-4', ratio: 0.7, tone: 'success' }]}
                centerLabel="20"
                testID="av"
                accessibilityLabel="20% capacity"
            />,
        );

        expect(tree.root.findByProps({ testID: 'av:capacity' }).props.children).toBe('20');
        expect(tree.root.findByProps({ accessibilityLabel: '20% capacity' })).toBeTruthy();
        // 2 limits -> 2 track + 2 progress arcs.
        expect(tree.root.findAllByType('Circle' as never).length).toBe(4);
        // No brand badge / status dot exist anymore.
        expect(tree.root.findAllByProps({ testID: 'av:health-dot' }).length).toBe(0);
        expect(tree.root.findAllByProps({ testID: 'av:badge' }).length).toBe(0);
    });

    it('hides the center label when null and renders a faint single track for no limits', () => {
        const tree = renderAvatar(
            <ConnectedServiceCapacityAvatar rings={[]} centerLabel={null} testID="av" />,
        );

        expect(tree.root.findAllByProps({ testID: 'av:capacity' }).length).toBe(0);
        // Empty rings -> a single faint track arc (1 track + 1 progress).
        expect(tree.root.findAllByType('Circle' as never).length).toBe(2);
    });

    it('renders a loading indicator (not an empty/"no usage" ring) while a snapshot loads', () => {
        // A slow load must read as "loading", not "no usage": the center shows a
        // spinner and the numeric capacity label is suppressed even if one is
        // passed, so a pending snapshot never looks like a genuinely-empty avatar.
        const tree = renderAvatar(
            <ConnectedServiceCapacityAvatar rings={[]} centerLabel="0" loading testID="av" />,
        );

        expect(tree.root.findByProps({ testID: 'av:loading' })).toBeTruthy();
        expect(tree.root.findAllByProps({ testID: 'av:capacity' }).length).toBe(0);
    });

    it('makes only a full allowance\'s number stand out, larger and in its own colour', () => {
        const numberStyle = (tree: ReactTestRenderer, testID: string) => Object.assign(
            {},
            ...[tree.root.findAll((node) => node.props.testID === testID && node.props.style)[0]!.props.style].flat(Infinity),
        ) as { color?: string; fontSize?: number; textShadowRadius?: number };
        const avatar = (centerLabel: string) => numberStyle(
            renderAvatar(<ConnectedServiceCapacityAvatar rings={[]} centerLabel={centerLabel} testID="av" />),
            'av:capacity',
        );
        const ring = (remainingPct: number) => numberStyle(renderAvatar(<ProviderUsageRing
            gauge={{ usedPct: 100 - remainingPct, remainingPct, tone: 'neutral', badgeLabel: '', ringValueLabel: String(remainingPct), usageRings: [] } as unknown as React.ComponentProps<typeof ProviderUsageRing>['gauge']}
            valueTestID="value"
        />), 'value');

        for (const style of [avatar, (label: string) => ring(Number(label))]) {
            const full = style('100');
            const partial = style('84');
            expect(full.color).not.toBe(partial.color);
            expect(full.fontSize).toBe(partial.fontSize! * 1.25);
        }
    });
});
