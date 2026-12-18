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
        meters: [{ meterId: 'weekly', label: 'Weekly', used: null, limit: null, unit: 'unknown', utilizationPct: 89,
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
        expect(selectAccountPoolQuotaExhaustion(groups, 'work', NOW)).toEqual({ untilMs: NOW + 3 * HOUR, observedAtMs: NOW - 500 });
        expect(selectAccountPoolQuotaExhaustion([group([{ profileId: 'work', state: { quotaExhaustedUntilMs: NOW - 1 } }])], 'work', NOW)).toBeNull();
        expect(selectAccountPoolQuotaExhaustion(groups, 'missing', NOW)).toBeNull();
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
        });
        expect(gauge?.remainingPct).toBe(0);
        expect(gauge?.ringValueLabel).toBe('0');
        expect(gauge?.allMeterRows.find((row) => row.label === 'Usage limit reached')?.resetAtMs).toBe(exhaustion.untilMs);
        // The measured windows stay as they were.
        expect(gauge?.allMeterRows.find((row) => row.meterId === 'weekly')?.remainingPct).toBe(11);
    });

    it('leaves the reading alone when it is newer than the pool report, already shows a used-up limit, or the time has passed', () => {
        const fresh = snapshot({ fetchedAt: NOW });
        expect(apply(fresh)).toBe(fresh);
        const alreadyZero = snapshot({ meters: [{ ...snapshot().meters[0]!, remainingPct: 0, utilizationPct: 100 }] });
        expect(apply(alreadyZero)).toBe(alreadyZero);
        const input = snapshot();
        expect(apply(input, { untilMs: NOW - 1, observedAtMs: NOW - 60_000 })).toBe(input);
    });
});
