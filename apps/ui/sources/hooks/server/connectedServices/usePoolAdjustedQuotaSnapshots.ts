import * as React from 'react';
import type { ConnectedServiceQuotaSnapshotV1 } from '@happier-dev/protocol';

import { readConnectedServiceQuotaOutOfDate } from '@/sync/domains/connectedServices/connectedServiceQuotaGauge';
import { applyPoolQuotaExhaustion, selectAccountPoolQuotaExhaustion } from '@/sync/domains/connectedServices/poolQuotaExhaustion';
import { nowServerMs } from '@/sync/runtime/time';
import { t } from '@/text';
import { useUnconfirmedReadingPoolGroups } from './useUnconfirmedReadingPoolGroups';

type QuotaSnapshots = Readonly<Record<string, ConnectedServiceQuotaSnapshotV1 | null>>;

/** Add pool observations at the shared connected-account boundary, not in individual gauges. */
export function usePoolAdjustedQuotaSnapshots(
    snapshots: QuotaSnapshots,
    fetchEnabled: boolean,
    runtimeResetTimes: readonly (number | null | undefined)[] = [],
) {
    const failedChecks = React.useMemo(() => Object.entries(snapshots).flatMap(([key, snapshot]) => {
        const failure = snapshot ? readConnectedServiceQuotaOutOfDate(snapshot) : null;
        if (!snapshot || !failure) return [];
        return [{ key, snapshot, serviceId: snapshot.serviceId, ...failure }];
    }), [snapshots]);
    const poolGroups = useUnconfirmedReadingPoolGroups(failedChecks, fetchEnabled);
    const exhaustions = React.useMemo(() => {
        const nowMs = nowServerMs();
        return failedChecks.flatMap(({ key, snapshot, serviceId, readingAtMs }) => {
            const groups = poolGroups.get(serviceId);
            const exhaustion = groups ? selectAccountPoolQuotaExhaustion(groups, snapshot.profileId, nowMs, readingAtMs ?? 0) : null;
            return exhaustion ? [{ key, snapshot, exhaustion }] : [];
        });
    }, [failedChecks, poolGroups]);
    const limitLiftedAt = useEarliestLimitLift([...runtimeResetTimes, ...exhaustions.map(({ exhaustion }) => exhaustion.untilMs)]);
    const adjustedSnapshots = React.useMemo(() => {
        if (exhaustions.length === 0) return snapshots;
        const nowMs = nowServerMs();
        let result: Record<string, ConnectedServiceQuotaSnapshotV1 | null> | undefined;
        for (const { key, snapshot, exhaustion } of exhaustions) {
            const adjusted = applyPoolQuotaExhaustion({ snapshot, exhaustion, nowMs, label: t('agentInput.providerUsage.limitReached') });
            if (adjusted !== snapshot) (result ??= { ...snapshots })[key] = adjusted;
        }
        return result ?? snapshots;
    }, [snapshots, exhaustions, limitLiftedAt]);
    return { adjustedSnapshots, limitLiftedAt };
}

// Browsers fire a longer timeout at once; a longer wait re-arms from the cap.
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * A reported limit, or a pool's used-up time, stops counting at its reset time, which no store update announces. Re-render
 * once at the earliest pending reset so every reader drops it then, not at its next unrelated change.
 */
function useEarliestLimitLift(resetTimes: readonly (number | null | undefined)[]): number | null {
    const [liftedAt, setLiftedAt] = React.useState<number | null>(null);
    const nowMs = nowServerMs();
    const nextResetAtMs = resetTimes.reduce<number | null>((earliest, resetAtMs) => (
        typeof resetAtMs === 'number' && resetAtMs > nowMs && (earliest === null || resetAtMs < earliest)
            ? resetAtMs : earliest
    ), null);
    React.useEffect(() => {
        if (nextResetAtMs === null) return;
        let timer: ReturnType<typeof setTimeout>;
        // Server time can be recalibrated backwards; publish only once the reset has really passed.
        const arm = () => {
            const remainingMs = nextResetAtMs - nowServerMs();
            if (remainingMs < 0) setLiftedAt(nextResetAtMs);
            else timer = setTimeout(arm, Math.min(remainingMs + 1, MAX_TIMER_DELAY_MS));
        };
        arm();
        return () => clearTimeout(timer);
    }, [nextResetAtMs]);
    return liftedAt;
}
