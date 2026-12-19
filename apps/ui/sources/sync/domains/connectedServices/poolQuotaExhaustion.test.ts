import { describe, expect, it } from 'vitest';
import type { ConnectedServiceAuthGroupV1, ConnectedServiceQuotaSnapshotV1 } from '@happier-dev/protocol';

import { computeConnectedServiceQuotaGaugeViewModel } from './connectedServiceQuotaGauge';
import { applyPoolQuotaExhaustion, selectAccountPoolQuotaExhaustion } from './poolQuotaExhaustion';

const NOW = 10_000_000;
const HOUR = 3_600_000;

function snapshot(patch: Partial<ConnectedServiceQuotaSnapshotV1> = {}): ConnectedServiceQuotaSnapshotV1 {
    return {
        v: 1, serviceId: 'claude-subscription', profileId: 'work', fetchedAt: NOW - HOUR, staleAfterMs: 60_000,
        planLabel: null, accountLabel: null,
        meters: [{ meterId: 'weekly', label: 'Weekly', used: null, limit: null, unit: 'requests', utilizationPct: 89,
            remainingPct: 11, resetsAt: NOW + 5 * HOUR, status: 'ok', details: {} }],
        ...patch,
    };
}

function group(members: ReadonlyArray<{ profileId: string; state: Record<string, unknown>; updatedAt?: number }>): ConnectedServiceAuthGroupV1 {
    return { members: members.map((member) => ({ profileId: member.profileId, state: member.state, updatedAt: member.updatedAt ?? 0 })) } as unknown as ConnectedServiceAuthGroupV1;
}

const formatter = {
    unavailable: () => 'Unavailable', remaining: ({ percent }: { percent: string }) => `${percent} left`,
    remainingWithReset: ({ percent, reset }: { percent: string; reset: string }) => `${percent} left · resets in ${reset}`,
    used: ({ used, limit }: { used: string; limit: string }) => `${used}/${limit} used`,
    durationNow: () => 'now', durationOutdated: () => 'outdated',
    durationDaysHours: ({ days, hours }: { days: number; hours: number }) => `${days}d ${hours}h`,
    durationHoursMinutes: ({ hours, minutes }: { hours: number; minutes: number }) => `${hours}h ${minutes}m`,
    durationMinutes: ({ minutes }: { minutes: number }) => `${minutes}m`,
    durationHoursMinutesSeconds: () => '', durationMinutesSeconds: () => '',
    subscriptionEnds: () => '', subscriptionEndsInDays: () => '', subscriptionRenews: () => '', subscriptionRenewsInDays: () => '',
};

describe('selectAccountPoolQuotaExhaustion', () => {
    it('takes the latest used-up time for the account across pools, ignoring others and past times', () => {
        const groups = [
            group([{ profileId: 'work', state: { quotaExhaustedUntilMs: NOW + HOUR, lastObservedAtMs: NOW - 1_000 } },
                { profileId: 'other', state: { quotaExhaustedUntilMs: NOW + 9 * HOUR } }]),
            group([{ profileId: 'work', state: { quotaExhaustedUntilMs: NOW + 3 * HOUR }, updatedAt: NOW - 500 }]),
        ];
        expect(selectAccountPoolQuotaExhaustion(groups, 'work', NOW, NOW - HOUR)).toEqual({ untilMs: NOW + 3 * HOUR, observedAtMs: NOW - 500 });
        expect(selectAccountPoolQuotaExhaustion([group([{ profileId: 'work', state: { quotaExhaustedUntilMs: NOW - 1 } }])], 'work', NOW, 0)).toBeNull();
        expect(selectAccountPoolQuotaExhaustion(groups, 'missing', NOW, 0)).toBeNull();
    });

    it('ignores a longer exhaustion report that predates the reading', () => {
        const groups = [
            group([{ profileId: 'work', state: { quotaExhaustedUntilMs: NOW + 3 * HOUR, lastObservedAtMs: NOW - HOUR } }]),
            group([{ profileId: 'work', state: { quotaExhaustedUntilMs: NOW + HOUR, lastObservedAtMs: NOW - 100 } }]),
        ];
        expect(selectAccountPoolQuotaExhaustion(groups, 'work', NOW, NOW - 500))
            .toEqual({ untilMs: NOW + HOUR, observedAtMs: NOW - 100 });
    });
});

describe('applyPoolQuotaExhaustion', () => {
    const exhaustion = { untilMs: NOW + 2 * HOUR, observedAtMs: NOW - 60_000 };
    const apply = (input: ConnectedServiceQuotaSnapshotV1, found = exhaustion) => applyPoolQuotaExhaustion({
        snapshot: input, exhaustion: found, nowMs: NOW, label: 'Usage limit reached',
    });

    it('shows the account as used up until the pool says it recovers, instead of an older, higher reading', () => {
        const overlaid = apply(snapshot());
        const gauge = computeConnectedServiceQuotaGaugeViewModel({
            snapshot: overlaid, windowMode: 'most_constrained', nowMs: NOW, formatter,
            quotaLimitSelection: { mode: 'selected', providerLimitIds: ['weekly'] },
        });
        expect(gauge?.remainingPct).toBe(0);
        expect(gauge?.ringValueLabel).toBe('0');
        expect(gauge?.allMeterRows.find((row) => row.label === 'Usage limit reached')?.resetAtMs).toBe(exhaustion.untilMs);
        // The measured windows stay as they were.
        expect(gauge?.allMeterRows.find((row) => row.meterId === 'weekly')?.remainingPct).toBe(11);
    });

    it('leaves the reading alone when it is newer than the pool report or the time has passed', () => {
        const fresh = snapshot({ fetchedAt: NOW });
        expect(apply(fresh)).toBe(fresh);
        const input = snapshot();
        expect(apply(input, { untilMs: NOW - 1, observedAtMs: NOW - 60_000 })).toBe(input);
    });

    it('only deduplicates account exhaustion against measured limits that are actually displayed', () => {
        const input = snapshot({ meters: [...snapshot().meters, {
            ...snapshot().meters[0]!, meterId: 'daily', remainingPct: 0, utilizationPct: 100,
        }] });
        const params = { snapshot: apply(input), windowMode: 'most_constrained' as const, nowMs: NOW, formatter };
        expect(computeConnectedServiceQuotaGaugeViewModel(params)?.allMeterRows.map(row => row.meterId))
            .toEqual(expect.arrayContaining(['daily', 'weekly']));
        expect(computeConnectedServiceQuotaGaugeViewModel(params)?.allMeterRows.map(row => row.meterId)).not.toContain('pool_exhausted');
        expect(computeConnectedServiceQuotaGaugeViewModel({
            ...params, quotaLimitSelection: { mode: 'selected', providerLimitIds: ['weekly'] },
        })?.allMeterRows.map(row => row.meterId)).toEqual(['pool_exhausted', 'weekly']);
    });
});
