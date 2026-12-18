import type { ConnectedServiceAuthGroupV1, ConnectedServiceQuotaMeterV1, ConnectedServiceQuotaSnapshotV1 } from '@happier-dev/protocol';

import { deriveQuotaMeterValues } from './deriveQuotaUtilizationPct';

/** An account an account pool has marked used up, and when the pool last observed that. */
export type PoolQuotaExhaustion = Readonly<{ untilMs: number; observedAtMs: number }>;

/**
 * The latest time any pool marks this account's usage as used up, for pools the account belongs to.
 * The pool learns it from a session's failure, so it can know what the usage endpoint could not say.
 */
export function selectAccountPoolQuotaExhaustion(
    groups: ReadonlyArray<ConnectedServiceAuthGroupV1>,
    profileId: string,
    nowMs: number,
): PoolQuotaExhaustion | null {
    let latest: PoolQuotaExhaustion | null = null;
    for (const group of groups) {
        for (const member of group.members) {
            if (member.profileId !== profileId) continue;
            const untilMs = member.state.quotaExhaustedUntilMs;
            if (typeof untilMs !== 'number' || untilMs <= nowMs) continue;
            if (latest === null || untilMs > latest.untilMs) {
                latest = { untilMs, observedAtMs: member.state.lastObservedAtMs ?? member.updatedAt };
            }
        }
    }
    return latest;
}

const POOL_EXHAUSTED_METER_ID = 'pool_exhausted';

/**
 * Adds a used-up limit, ending when the pool expects the account back, to a reading that is older than
 * the pool's report. The pool does not say which window ran out, so the limit stands beside the
 * measured windows instead of editing one. Returns the same snapshot when the reading is newer, already
 * shows a used-up limit that has not reset, or the time has passed.
 */
export function applyPoolQuotaExhaustion(params: Readonly<{
    snapshot: ConnectedServiceQuotaSnapshotV1;
    exhaustion: PoolQuotaExhaustion | null;
    nowMs: number;
    label: string;
}>): ConnectedServiceQuotaSnapshotV1 {
    const { snapshot, exhaustion, nowMs } = params;
    if (!exhaustion || exhaustion.untilMs <= nowMs) return snapshot;
    if ((snapshot.fetchedAtMs ?? snapshot.fetchedAt) >= exhaustion.observedAtMs) return snapshot;
    const showsUsedUpLimit = snapshot.meters.some((meter) => (
        deriveQuotaMeterValues(meter).remainingPct === 0 && (meter.resetAtMs ?? meter.resetsAt ?? 0) > nowMs
    ));
    if (showsUsedUpLimit) return snapshot;
    const meter: ConnectedServiceQuotaMeterV1 = {
        meterId: POOL_EXHAUSTED_METER_ID,
        label: params.label,
        used: null,
        limit: null,
        remainingPct: 0,
        resetAtMs: exhaustion.untilMs,
        unit: 'unknown',
        utilizationPct: 100,
        resetsAt: exhaustion.untilMs,
        status: 'ok',
        confidence: 'exact',
        details: { limitCategory: 'usage_limit' },
    };
    return { ...snapshot, meters: [...snapshot.meters, meter] };
}
