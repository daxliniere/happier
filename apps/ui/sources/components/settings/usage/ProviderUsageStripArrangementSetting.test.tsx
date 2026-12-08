import * as React from 'react';
import { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { arrangeProviderUsageStripEntries } from '@/components/sessions/usage/arrangeProviderUsageStrip';
import { renderScreen } from '@/dev/testkit';
import { installAgentAssetLoader } from '@/dev/testkit/mocks/agentAssets';

import { ProviderUsageStripArrangementContent } from './ProviderUsageStripArrangementSetting';

// SVG is a native rendering boundary.
vi.mock('react-native-svg', () => ({
    Svg: (props: Record<string, unknown> & { children?: React.ReactNode }) => React.createElement('Svg', props, props.children),
    SvgXml: (props: Record<string, unknown>) => React.createElement('SvgXml', props),
    Circle: (props: Record<string, unknown>) => React.createElement('Circle', props),
}));

const entries = [
    { key: 'claude', agentId: 'claude', label: 'Claude' },
    { key: 'codex', agentId: 'codex', label: 'Codex' },
    { key: 'devin', agentId: 'devin', label: 'Devin' },
] as const;

beforeEach(async () => { await installAgentAssetLoader(); });

describe('HUD usage ring arrangement', () => {
    it('shows rings in the saved order, new accounts after them, without the hidden ones', () => {
        expect(arrangeProviderUsageStripEntries(entries, ['devin', 'gone', 'claude'], ['claude']).map((entry) => entry.key))
            .toEqual(['devin', 'codex']);
    });

    it('hides a ring and moves one, keeping the saved place of an account that is not listed', async () => {
        const onChangeOrder = vi.fn();
        const onChangeHiddenKeys = vi.fn();
        const screen = await renderScreen(<ProviderUsageStripArrangementContent
            entries={entries}
            order={['gone']}
            hiddenKeys={['gone']}
            onChangeOrder={onChangeOrder}
            onChangeHiddenKeys={onChangeHiddenKeys}
        />);

        const toggle = screen.root.findAll((node) => node.props.testID === 'settings-usage-hud-ring:codex:shown'
            && typeof node.props.onValueChange === 'function')[0]!;
        expect(toggle.props.accessibilityLabel).toBe('Show Codex in the header');
        act(() => toggle.props.onValueChange(false));
        expect(onChangeHiddenKeys).toHaveBeenCalledWith(['gone', 'codex']);

        const handle = screen.root.findAll((node) => node.props.testID === 'settings-usage-hud-ring:devin:drag'
            && typeof node.props.onAccessibilityAction === 'function')[0]!;
        await act(async () => { handle.props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }); });
        expect(onChangeOrder).toHaveBeenCalledWith(['claude', 'devin', 'codex', 'gone']);
    });
});
