import * as React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installAgentAssetLoader } from '@/dev/testkit/mocks/agentAssets';
import { renderScreen } from '@/dev/testkit';
import { computeConnectedServiceQuotaGaugeViewModel } from '@/sync/domains/connectedServices/connectedServiceQuotaGauge';
import { t } from '@/text';
import { connectedServiceQuotaGaugeFormatter } from './connectedServiceQuotaGaugeFormatter';
import { ProviderUsageStripContent } from './ProviderUsageStrip';

// These presentation tests have no signed-in account or refresh in progress.
vi.mock('@/auth/context/AuthContext', () => ({ useAuth: () => ({ credentials: null }) }));
// Native boundary: no SafeAreaProvider exists in a render test. Keep the real context exports.
vi.mock('react-native-safe-area-context', async (importOriginal) => ({
    ...(await importOriginal<typeof import('react-native-safe-area-context')>()),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// SVG is a native rendering boundary; the actual rings, popup and quota projection stay real.
vi.mock('react-native-svg', () => ({
    Svg: (props: Record<string, unknown> & { children?: React.ReactNode }) => React.createElement('Svg', props, props.children),
    SvgXml: (props: Record<string, unknown>) => React.createElement('SvgXml', props),
    Circle: (props: Record<string, unknown>) => React.createElement('Circle', props),
}));

const now = Date.parse('2026-11-01T12:00:00Z');
function gauge(serviceId: 'anthropic' | 'openai-codex', meterId: string, used: number) {
    const result = computeConnectedServiceQuotaGaugeViewModel({
        snapshot: {
            v: 1, serviceId, profileId: 'work', fetchedAt: now, staleAfterMs: 60_000,
            planLabel: null, accountLabel: 'Work', meters: [{
                meterId, label: meterId, used, limit: 100, unit: 'count', utilizationPct: null,
                resetsAt: now + 3_600_000, status: 'ok', details: {},
            }],
        },
        windowMode: 'most_constrained', nowMs: now, formatter: connectedServiceQuotaGaugeFormatter,
        providerDisplayName: serviceId === 'openai-codex' ? 'Codex' : 'Claude',
    });
    if (!result) throw new Error('Expected a measured usage gauge');
    return result;
}

beforeEach(async () => { await installAgentAssetLoader(); vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => { vi.useRealTimers(); });

describe('ProviderUsageStrip', () => {
    it('toggles every provider together from the whole HUD, including its unused space', async () => {
        const refresh = vi.fn();
        const screen = await renderScreen(<ProviderUsageStripContent
            entries={[
                { key: 'codex', agentId: 'codex', label: 'Codex', gauge: {
                    ...gauge('openai-codex', 'weekly', 100), outOfDate: { readingAtMs: now - 1000, failedAtMs: now },
                } },
                { key: 'claude', agentId: 'claude', label: 'Claude', gauge: gauge('anthropic', 'five_hour', 30) },
            ]}
            onRefresh={refresh}
        />);
        expect(screen.findByTestId('agent-input-provider-usage-meter:weekly')).toBeNull();
        const hud = () => screen.findHostByTestId('sessions-provider-usage-strip')!;
        expect(hud().props.accessibilityRole).toBe('button');
        expect(hud().props.accessibilityLabel).toContain(t('agentInput.providerUsage.outOfDateAccessibility'));
        act(() => hud().props.onPress());
        expect(screen.findByTestId('agent-input-provider-usage-meter:weekly')).toBeTruthy();
        expect(screen.findByTestId('agent-input-provider-usage-meter:five_hour')).toBeTruthy();
        expect(screen.findByTestId('agent-input-provider-usage-meter-bar:weekly')).toBeTruthy();
        expect(screen.getTextContent()).toContain('0% left');
        expect(screen.getTextContent()).toContain('70% left');
        expect(screen.getTextContent()).toContain('resets in');
        expect(screen.getTextContent()).toContain('Codex usage');
        expect(screen.getTextContent()).toContain('Claude usage');
        expect(refresh).toHaveBeenCalledWith('codex');
        // A second tap anywhere in the same HUD closes the shared panel.
        act(() => hud().props.onPress());
        expect(screen.findByTestId('agent-input-provider-usage-meter:weekly')).toBeNull();
        act(() => hud().props.onPress());
        expect(screen.findByTestId('agent-input-provider-usage-meter:weekly')).toBeTruthy();
        expect(screen.findByTestId('agent-input-provider-usage-meter:five_hour')).toBeTruthy();
        expect(refresh).toHaveBeenCalledTimes(3);
    });

    it('closes when the open panel itself is tapped, without refreshing again', async () => {
        const refresh = vi.fn();
        const screen = await renderScreen(<ProviderUsageStripContent
            entries={[{ key: 'codex', agentId: 'codex', label: 'Codex', gauge: gauge('openai-codex', 'weekly', 10) }]}
            onRefresh={refresh}
        />);
        act(() => screen.findHostByTestId('sessions-provider-usage-strip')!.props.onPress());
        act(() => screen.findHostByTestId('sessions-provider-usage-sections')!.props.onPress());
        expect(screen.findByTestId('agent-input-provider-usage-meter:weekly')).toBeNull();
        expect(refresh).toHaveBeenCalledOnce();
    });

    it('closes from the screen-reader dismiss gesture', async () => {
        const screen = await renderScreen(<ProviderUsageStripContent
            entries={[{ key: 'codex', agentId: 'codex', label: 'Codex', gauge: gauge('openai-codex', 'weekly', 10) }]}
            onRefresh={vi.fn()}
        />);
        act(() => screen.findHostByTestId('sessions-provider-usage-strip')!.props.onPress());
        const panel = screen.findHostByTestId('sessions-provider-usage-sections')!;
        expect(panel.props.accessibilityActions).toEqual([{ name: 'escape' }]);
        act(() => panel.props.onAccessibilityAction({ nativeEvent: { actionName: 'escape' } }));
        expect(screen.findByTestId('agent-input-provider-usage-meter:weekly')).toBeNull();
        // iOS delivers the two-finger Z gesture through its own handler.
        act(() => screen.findHostByTestId('sessions-provider-usage-strip')!.props.onPress());
        act(() => screen.findHostByTestId('sessions-provider-usage-sections')!.props.onAccessibilityEscape());
        expect(screen.findByTestId('agent-input-provider-usage-meter:weekly')).toBeNull();
    });

    it('opens the shared details from a configured provider with no figures', async () => {
        const screen = await renderScreen(<ProviderUsageStripContent
            entries={[
                { key: 'codex', agentId: 'codex', label: 'Codex', gauge: gauge('openai-codex', 'weekly', 10) },
                { key: 'claude', agentId: 'claude', label: 'Claude', gauge: null },
            ]}
            onRefresh={vi.fn()}
        />);
        act(() => screen.findHostByTestId('sessions-provider-usage-strip')!.props.onPress());
        expect(screen.findByTestId('agent-input-provider-usage-meter:weekly')).toBeTruthy();
        expect(screen.getTextContent()).toContain('Claude');
        expect(screen.getTextContent()).toContain('Unavailable');
    });

    it('shows each account separately, numbering them only in the opened panel', async () => {
        const screen = await renderScreen(<ProviderUsageStripContent
            entries={[
                { key: 'claude:1', agentId: 'claude', label: 'Claude 1', gauge: { ...gauge('anthropic', 'five_hour', 30), providerDisplayName: 'Claude 1' } },
                { key: 'claude:2', agentId: 'claude', label: 'Claude 2', gauge: null },
            ]}
            onRefresh={vi.fn()}
        />);
        expect(screen.findByTestId('sessions-provider-usage-item:claude:1')).toBeTruthy();
        expect(screen.findByTestId('sessions-provider-usage-item:claude:2')).toBeTruthy();
        expect(screen.getTextContent()).not.toContain('Claude 1');
        act(() => screen.findHostByTestId('sessions-provider-usage-strip')!.props.onPress());
        expect(screen.getTextContent()).toContain('Claude 1 usage');
        expect(screen.getTextContent()).toContain('Claude 2');
    });

    it('keeps an account hidden from the header in the opened panel', async () => {
        const refresh = vi.fn();
        const claude = { key: 'claude', agentId: 'claude', label: 'Claude', gauge: gauge('anthropic', 'five_hour', 30) } as const;
        const codex = { key: 'codex', agentId: 'codex', label: 'Codex', gauge: gauge('openai-codex', 'weekly', 10) } as const;
        const screen = await renderScreen(<ProviderUsageStripContent
            entries={[codex]}
            panelEntries={[claude, codex]}
            onRefresh={refresh}
        />);
        expect(screen.findByTestId('sessions-provider-usage-item:claude')).toBeNull();
        act(() => screen.findHostByTestId('sessions-provider-usage-strip')!.props.onPress());
        expect(screen.findByTestId('sessions-provider-usage-section:claude')).toBeTruthy();
        expect(screen.findByTestId('sessions-provider-usage-section:codex')).toBeTruthy();
        expect(refresh).toHaveBeenCalledWith('claude');
    });
});
