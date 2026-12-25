import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { computeConnectedServiceQuotaGaugeViewModel } from '@/sync/domains/connectedServices/connectedServiceQuotaGauge';

import type { ConnectedServiceQuotaGaugeLabelFormatter, ConnectedServiceQuotaGaugeViewModel } from '@/sync/domains/connectedServices/connectedServiceQuotaGauge';
import { renderScreen } from '@/dev/testkit';
import { t } from '@/text';

import { AgentInputProviderUsageBadge } from './AgentInputProviderUsageBadge';

// These presentation tests have no signed-in account or refresh in progress.
vi.mock('@/auth/context/AuthContext', () => ({ useAuth: () => ({ credentials: null }) }));

const FIXTURE_NOW_MS = Date.parse('2026-05-12T00:00:00.000Z');

// Pin the clock so the live reset countdown renders the same text in every test.
beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXTURE_NOW_MS);
});

afterEach(() => {
    vi.useRealTimers();
});

// SVG is a native rendering boundary; the usage and capacity rings remain real.
vi.mock('react-native-svg', () => ({
    Svg: (props: Record<string, unknown> & { children?: React.ReactNode }) => React.createElement('Svg', props, props.children),
    Circle: (props: Record<string, unknown>) => React.createElement('Circle', props),
}));

const fixtureFormatter: ConnectedServiceQuotaGaugeLabelFormatter = {
    remaining: ({ percent }) => `${percent} left`,
    remainingWithReset: ({ percent, reset }) => `${percent} left · resets in ${reset}`,
    unavailable: () => 'Unavailable',
    used: ({ used, limit }) => `${used}/${limit} used`,
    durationNow: () => 'now',
    durationOutdated: () => 'outdated',
    durationDaysHours: ({ days, hours }) => `${days}d ${hours}h`,
    durationHoursMinutes: ({ hours, minutes }) => `${hours}h ${minutes}m`,
    durationMinutes: ({ minutes }) => `${minutes}m`,
    durationHoursMinutesSeconds: ({ hours, minutes, seconds }) => `${hours}h ${minutes}m ${seconds}s`,
    durationMinutesSeconds: ({ minutes, seconds }) => `${minutes}m ${seconds}s`,
    subscriptionEnds: ({ date }) => `Ends ${date}`,
    subscriptionEndsInDays: ({ days }) => `Ends in ${days} day${days === 1 ? '' : 's'}`,
    subscriptionRenews: ({ date }) => `Renews ${date}`,
    subscriptionRenewsInDays: ({ days }) => `Renews in ${days} day${days === 1 ? '' : 's'}`,
};

function viewModel(): ConnectedServiceQuotaGaugeViewModel {
    return {
        serviceId: 'openai-codex',
        providerDisplayName: 'Codex',
        activeAccountDisplayLabel: 'Work account',
        remainingPct: 18,
        usedPct: 82,
        valueLabel: '18% left',
        ringValueLabel: '18',
        badgeLabel: '18% left',
        scopePrefix: null,
        primaryValueSemantics: 'remaining',
        detailRightLabel: '18% left · resets in 2h 0m',
        usedLimitLabel: '82/100 used',
        resetLabel: '2h 0m 0s',
        tone: 'warning',
        isStale: false,
        outOfDate: null,
        recoveryCreditSummary: {
            availableCount: 1,
            nextExpiresAtMs: null,
            providerCreditId: null,
        },
        effectiveMeter: {
            meterId: 'weekly',
            label: 'Weekly',
            used: 82,
            limit: 100,
            unit: 'count',
            utilizationPct: null,
            resetsAt: 0,
            status: 'ok',
            details: {},
        },
        allMeterRows: [{
            meterId: 'weekly',
            label: 'Weekly',
            isSpendMeter: false,
            remainingPct: 18,
            usedPct: 82,
            detailRightSemantics: 'remaining',
            detailRightLabel: '18% left · resets in 2h 0m 0s',
            usedLimitSemantics: 'used',
            usedLimitLabel: '82/100 used',
            resetAtMs: FIXTURE_NOW_MS + 2 * 60 * 60 * 1000,
            resetLabel: '2h 0m 0s',
            tone: 'warning',
        }],
        usageRings: [],
    };
}

describe('AgentInputProviderUsageBadge', () => {
    it('ticks only the visible quota details and keeps one timer for two deadlines', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_700_000_000_000);
        try {
            const vm = viewModel();
            const resetAtMs = Date.now() + 10_000;
            const screen = await renderScreen(<AgentInputProviderUsageBadge viewModel={{
                ...vm,
                allMeterRows: [
                    { ...vm.allMeterRows[0]!, remainingPct: 0, resetAtMs },
                    { ...vm.allMeterRows[0]!, meterId: 'second', remainingPct: 0, resetAtMs },
                ],
            }} />);
            const closedTimers = vi.getTimerCount();
            act(() => screen.findByTestId('agent-input-provider-usage-badge')?.props.onPress?.());
            const firstLabel = screen.getTextContent();
            const openTimers = vi.getTimerCount();
            await act(async () => { vi.advanceTimersByTime(2_000); });
            expect(screen.getTextContent()).not.toBe(firstLabel);
            expect(openTimers - closedTimers).toBe(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps unmeasured usage details without drawing a fabricated empty percentage bar', async () => {
        const vm = computeConnectedServiceQuotaGaugeViewModel({
            snapshot: { v: 1, serviceId: 'openai-codex', profileId: 'work', fetchedAt: 1_000, staleAfterMs: 60_000,
                planLabel: null, accountLabel: null, meters: [
                    { meterId: 'weekly', label: 'Weekly', used: 82, limit: 100, unit: 'count', utilizationPct: null, resetsAt: null, status: 'ok', details: {} },
                    { meterId: 'reached', label: 'Reached', used: null, limit: null, unit: 'count', utilizationPct: null, resetsAt: 9_000, status: 'unavailable', details: {} },
                ] },
            windowMode: 'most_constrained', nowMs: 2_000, formatter: fixtureFormatter,
        });
        if (!vm) throw new Error('Expected a measured quota gauge');
        const screen = await renderScreen(<AgentInputProviderUsageBadge viewModel={vm} />);
        act(() => { screen.findByTestId('agent-input-provider-usage-badge')?.props.onPress?.(); });
        expect(screen.findByTestId('agent-input-provider-usage-meter:reached')).toBeTruthy();
        expect(screen.findByTestId('agent-input-provider-usage-meter-bar:reached')).toBeNull();
    });
    it('nests selected global windows in one remaining-first gauge with both accessible names', async () => {
        const vm = computeConnectedServiceQuotaGaugeViewModel({
            snapshot: {
                v: 1, serviceId: 'openai-codex', profileId: 'work', fetchedAt: 1_000, staleAfterMs: 60_000,
                planLabel: null, accountLabel: null, meters: [
                    { meterId: 'weekly', label: 'Weekly', used: 82, limit: 100, unit: 'count', utilizationPct: null,
                        resetsAt: null, status: 'ok', details: { limitCategory: 'usage_limit' } },
                    { meterId: 'daily', label: 'Daily', used: 30, limit: 100, unit: 'count', utilizationPct: null,
                        resetsAt: null, status: 'ok', details: { limitCategory: 'usage_limit' } },
                ],
            },
            windowMode: 'most_constrained', windowModes: ['weekly', 'daily'], numberWindowMode: 'daily', nowMs: 2_000,
            formatter: fixtureFormatter,
        });
        if (!vm) throw new Error('Expected a reported quota gauge');
        const screen = await renderScreen(<AgentInputProviderUsageBadge viewModel={vm} />);

        // The centre number follows its own chosen window (daily), not the most constrained ring.
        expect(screen.findByTestId('agent-input-provider-usage-value')?.props.children).toBe('70');
        const progress = screen.findByTestId('agent-input-provider-usage-ring')?.findAll((node) => String(node.type) === 'Circle' && typeof node.props.strokeDashoffset === 'number') ?? [];
        expect(progress).toHaveLength(2);
        expect(progress[0].props.r).toBeGreaterThan(progress[1].props.r);
        expect(progress[0].props.cx).toBe(progress[1].props.cx);
        expect(progress[0].props.cy).toBe(progress[1].props.cy);
        for (const [index, remainingFraction] of [0.18, 0.70].entries()) {
            const circumference = 2 * Math.PI * progress[index].props.r;
            // Remaining arcs end at 12 o'clock: the offset skips the used share.
            expect(1 + progress[index].props.strokeDashoffset / circumference).toBeCloseTo(remainingFraction);
        }
        const imageLabels = screen.findAll((node) => typeof node.type === 'string' && node.props.accessibilityRole === 'image')
            .map((node) => node.props.accessibilityLabel);
        expect(imageLabels).toHaveLength(1);
        expect(imageLabels[0]).toContain('Weekly 18% left');
        expect(imageLabels[0]).toContain('Daily 70% left');
        const aggregate = String(screen.findByTestId('agent-input-provider-usage-badge')?.props.accessibilityLabel);
        expect(aggregate).toContain('Weekly 18% left');
        expect(aggregate).toContain('Daily 70% left');
        act(() => { screen.findByTestId('agent-input-provider-usage-badge')?.props.onPress?.(); });
        expect(screen.findByTestId('agent-input-provider-usage-meter:daily')).toBeTruthy();
    });

    it('keeps the gauge size steady on hover and shrinks it only while pressed', async () => {
        const screen = await renderScreen(<AgentInputProviderUsageBadge viewModel={viewModel()} />);
        const style = screen.findByTestId('agent-input-provider-usage-badge')?.props.style;
        const resolve = (state: { pressed: boolean; hovered?: boolean }) => {
            const resolved = typeof style === 'function' ? style(state) : style;
            return Object.assign({}, ...[resolved].flat(Infinity).filter(Boolean)) as Record<string, unknown>;
        };
        expect(resolve({ pressed: false, hovered: true }).transform).toBeUndefined();
        expect(resolve({ pressed: true, hovered: true }).transform).toEqual([{ scale: 0.96 }]);
    });

    it('keeps meter labels off by default and shows them when enabled', async () => {
        const vm = { ...viewModel(), usageRings: [
            { meterId: 'five_hour', label: '5-hour', usedPct: 10, ringValueLabel: '90', valueLabel: '90% left', tone: 'neutral' as const },
        ] };
        const screen = await renderScreen(<AgentInputProviderUsageBadge viewModel={vm} />);
        expect(screen.findByTestId('agent-input-provider-usage-meter-label')).toBeNull();
        await screen.update(<AgentInputProviderUsageBadge viewModel={vm} showLabels />);
        expect(screen.findByTestId('agent-input-provider-usage-meter-label')).toBeTruthy();
    });

    it.each([0, 34, 100])('fills and announces the single ring by its %i percent remaining', async (remainingPct) => {
        const vm = computeConnectedServiceQuotaGaugeViewModel({
            snapshot: {
                v: 1, serviceId: 'openai-codex', profileId: 'work', fetchedAt: 1_000, staleAfterMs: 60_000,
                planLabel: null, accountLabel: null,
                meters: [{
                    meterId: 'five_hour', label: '5-hour', used: 100 - remainingPct, limit: 100,
                    unit: 'count', utilizationPct: null, resetsAt: null, status: 'ok', details: {},
                }],
            },
            windowMode: 'most_constrained', nowMs: 2_000, formatter: fixtureFormatter,
        });
        if (!vm) throw new Error('Expected a measured quota gauge');
        const screen = await renderScreen(<AgentInputProviderUsageBadge viewModel={vm} />);

        const expectRemainingFill = () => {
            const arcs = screen.findAll(node => String(node.type) === 'Circle' && typeof node.props.strokeDashoffset === 'number');
            expect(arcs).toHaveLength(1);
            const circumference = 2 * Math.PI * arcs[0].props.r;
            expect(1 + arcs[0].props.strokeDashoffset / circumference).toBeCloseTo(remainingPct / 100);
            expect(screen.findByTestId('agent-input-provider-usage-value')?.props.children).toBe(String(remainingPct));
        };
        expectRemainingFill();
        const label = String(screen.findByTestId('agent-input-provider-usage-badge')?.props.accessibilityLabel);
        expect(label).toContain(`${remainingPct}% left`);
        expect(label).not.toContain('used');
        await screen.update(<AgentInputProviderUsageBadge viewModel={{ ...vm, usageRings: [] }} />);
        expectRemainingFill();
    });

    it('keeps subscription details live while the usage popover remains open', async () => {
        const firstViewModel = {
            ...viewModel(),
            subscription: {
                summary: 'Renews 15 September',
                period: '15 August – 15 September',
                status: 'renewing' as const,
                checkedLabel: 'Checked 1 minute ago',
                notice: null,
                accessUntilLabel: null,
                isLastKnown: false,
            },
        };
        const screen = await renderScreen(<AgentInputProviderUsageBadge viewModel={firstViewModel} />);
        act(() => screen.findByTestId('agent-input-provider-usage-badge')?.props.onPress?.());
        expect(screen.findByTestId('agent-input-provider-usage-subscription:renewal')?.props.children).toBe(t('connectedServices.subscription.renewalOn'));
        await screen.update(<AgentInputProviderUsageBadge viewModel={{
            ...firstViewModel,
            subscription: { ...firstViewModel.subscription, status: 'ending', summary: 'Ends 15 September' },
        }} />);
        expect(screen.findByTestId('agent-input-provider-usage-subscription:renewal')?.props.children).toBe(t('connectedServices.subscription.renewalOff'));
        await screen.update(<AgentInputProviderUsageBadge viewModel={{
            ...firstViewModel,
            subscription: { ...firstViewModel.subscription, status: 'active', summary: null, period: null },
        }} />);
        expect(screen.findByTestId('agent-input-provider-usage-subscription:renewal')?.props.children).toBe(t('connectedServices.subscription.active'));
        expect(screen.findByTestId('agent-input-provider-usage-subscription:summary')).toBeNull();
        await screen.update(<AgentInputProviderUsageBadge viewModel={viewModel()} />);
        expect(screen.findByTestId('agent-input-provider-usage-subscription')).toBeNull();
    });

    it('counts an open meter reset down live, one second per tick, without a parent re-render', async () => {
        const vm = viewModel();
        const screen = await renderScreen(<AgentInputProviderUsageBadge viewModel={vm} />);
        act(() => screen.findByTestId('agent-input-provider-usage-badge')?.props.onPress?.());
        expect(screen.getTextContent()).toContain('resets in 2h 0m');
        expect(screen.getTextContent()).not.toContain('resets in 2h 0m 0s');
        await screen.update(<AgentInputProviderUsageBadge viewModel={{
            ...vm, allMeterRows: vm.allMeterRows.map((row) => ({ ...row, remainingPct: 0 })),
        }} />);
        expect(screen.getTextContent()).toContain('resets in 2h 0m 0s');

        act(() => { vi.advanceTimersByTime(1_000); });
        expect(screen.getTextContent()).toContain('resets in 1h 59m 59s');
    });

    it('removes the duplicated top quota summary and keeps consistent group spacing', async () => {
        const firstViewModel = {
            ...viewModel(),
            subscription: {
                summary: 'Ends 15 September',
                period: null,
                status: 'ending' as const,
                checkedLabel: 'Checked 1 minute ago',
                notice: null,
                accessUntilLabel: null,
                isLastKnown: false,
            },
        };
        const screen = await renderScreen(<AgentInputProviderUsageBadge viewModel={firstViewModel} />);
        act(() => screen.findByTestId('agent-input-provider-usage-badge')?.props.onPress?.());

        const quotaSummaryOccurrences = screen.getTextContent().split(firstViewModel.detailRightLabel).length - 1;
        expect(quotaSummaryOccurrences).toBe(1);
        expect(flattenStyle(screen.findByTestId('agent-input-provider-usage-subscription')?.props.style).gap).toBe(0);
        expect(flattenStyle(screen.findByTestId('agent-input-provider-usage-meter:weekly')?.props.style).marginTop).toBe(12);
    });

    it('keeps the real ring progress stable when parent supplies unchanged gauge display data', async () => {
        const firstViewModel = viewModel();
        const screen = await renderScreen(
            <AgentInputProviderUsageBadge viewModel={firstViewModel} />,
        );

        const progressBefore = screen.findByTestId('agent-input-provider-usage-ring')?.findAll((node) => String(node.type) === 'Circle' && typeof node.props.strokeDashoffset === 'number')[0]?.props.strokeDashoffset;
        expect(progressBefore).toBeTypeOf('number');
        await screen.update(
            <AgentInputProviderUsageBadge viewModel={{ ...firstViewModel }} />,
        );
        expect(screen.findByTestId('agent-input-provider-usage-ring')?.findAll((node) => String(node.type) === 'Circle' && typeof node.props.strokeDashoffset === 'number')[0]?.props.strokeDashoffset).toBe(progressBefore);
        act(() => screen.tree.unmount());
    });

    it('redraws the ring as out of date when only a failed check arrives', async () => {
        const current = viewModel();
        const outOfDateLabel = t('agentInput.providerUsage.outOfDateAccessibility');
        const ringLabel = () => String(screen.findAll((node) => typeof node.type === 'string'
            && node.props.accessibilityRole === 'image')[0]?.props.accessibilityLabel);
        const screen = await renderScreen(<AgentInputProviderUsageBadge viewModel={current} />);
        const buttonLabel = () => String(screen.findByTestId('agent-input-provider-usage-badge')?.props.accessibilityLabel);
        expect(ringLabel()).not.toContain(outOfDateLabel);
        expect(buttonLabel()).not.toContain(outOfDateLabel);
        await screen.update(<AgentInputProviderUsageBadge
            viewModel={{ ...current, outOfDate: { readingAtMs: FIXTURE_NOW_MS - 60_000, failedAtMs: FIXTURE_NOW_MS } }} />);
        expect(ringLabel()).toContain(outOfDateLabel);
        expect(buttonLabel()).toContain(outOfDateLabel);
        act(() => screen.tree.unmount());
    });

    it('shows recovery credits in the popover and applies them through the provided action', async () => {
        const onRecoveryCreditPress = vi.fn();
        const screen = await renderScreen(
            <AgentInputProviderUsageBadge
                viewModel={viewModel()}
                onRecoveryCreditPress={onRecoveryCreditPress}
            />,
        );

        act(() => {
            screen.findByTestId('agent-input-provider-usage-badge')?.props.onPress?.();
        });

        const meterFill = screen.findByTestId('agent-input-provider-usage-meter-bar:weekly:fill');
        // Remaining-first fill: the row label says "18% left", so the bar fills 18% (battery model;
        // user decision 2026-07-10 reverting the consumption-fill flip in 5ad4d06be).
        expect(flattenStyle(meterFill?.props.style).width).toBe('18%');

        expect(screen.getTextContent()).toContain('1 reset available');
        const action = screen.tree.root.findAll((node) => node.props?.testID === 'agent-input-provider-usage-recovery-credit-action')[0] ?? null;
        expect(action).toBeTruthy();

        act(() => {
            action?.props.onPress?.();
        });

        expect(onRecoveryCreditPress).toHaveBeenCalledTimes(1);
        act(() => screen.tree.unmount());
    });
});

function flattenStyle(style: unknown): Record<string, unknown> {
    if (!style) return {};
    if (Array.isArray(style)) {
        return style.reduce<Record<string, unknown>>((acc, entry) => ({ ...acc, ...flattenStyle(entry) }), {});
    }
    return typeof style === 'object' ? style as Record<string, unknown> : {};
}
