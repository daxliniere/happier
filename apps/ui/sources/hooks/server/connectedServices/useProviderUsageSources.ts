import * as React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { storage } from '@/sync/domains/state/storage';
import type { AccountProfile, ConnectedServiceQuotaRecoveryCreditsV1, SessionRuntimeIssueV1 } from '@happier-dev/protocol';

import { resolveDefaultProviderUsageProfileRef } from '@/components/sessions/usage/resolveDefaultProviderUsageProfileRef';
import { selectProviderUsageDisplaySnapshot, type ProviderUsageDisplayConnectedServiceProfileRef } from '@/sync/domains/connectedServices/accountUsage/selectors';
import {
    readConnectedServiceQuotaOutOfDate,
    selectConnectedServiceSessionProviderUsageGaugeSource,
} from '@/sync/domains/connectedServices/connectedServiceQuotaGauge';
import { applyPoolQuotaExhaustion, selectAccountPoolQuotaExhaustion, type PoolQuotaExhaustion } from '@/sync/domains/connectedServices/poolQuotaExhaustion';
import { connectedServiceProfileKey } from '@/sync/domains/connectedServices/connectedServiceProfilePreferences';
import { nowServerMs } from '@/sync/runtime/time';
import { selectProviderUsageRecordIds, selectProviderUsageRuntimeIssuesForAccounts } from '@/sync/store/hooks';
import { t } from '@/text';
import { useConnectedServiceQuotaSnapshots } from './useConnectedServiceQuotaSnapshots';
import { useProviderAccountUsageSnapshots } from './useProviderAccountUsageSnapshots';
import { useUnconfirmedReadingPoolGroups, type UnconfirmedReading } from './useUnconfirmedReadingPoolGroups';

type UsageRequest = Readonly<{
    providerId: string | null;
    profileRef?: (ProviderUsageDisplayConnectedServiceProfileRef & { groupId?: string }) | null;
    metadataRecordIds?: readonly string[];
    nativeAccount?: boolean;
    sessionCheckNowSupported?: boolean;
    recoveryCredits?: ConnectedServiceQuotaRecoveryCreditsV1 | null;
}>;

/**
 * Account usage has one read owner. HUD, picker and composers supply account identity;
 * they never choose between session failures, native observations and connected quotas.
 * Fetch demand controls network work, not access to already observed usage.
 */
export function useProviderUsageSources(params: Readonly<{
    requests: readonly UsageRequest[];
    connectedServices: ReadonlyArray<AccountProfile['connectedServicesV2'][number]>;
    fetchEnabled: boolean;
}>) {
    const knownRecordIds = storage(useShallow(state => selectProviderUsageRecordIds(state.sessions)));
    const targets = React.useMemo(() => params.requests.map((request) => {
        const defaultRef = resolveDefaultProviderUsageProfileRef({
            agentId: request.providerId, connectedServices: params.connectedServices,
        });
        const profileRef: UsageRequest['profileRef'] = request.profileRef ?? (defaultRef && !request.nativeAccount && !request.metadataRecordIds?.length
            ? { ...defaultRef, provenance: 'connected_binding_profile' as const } : null);
        return { ...request, profileRef };
    }), [params.requests, params.connectedServices]);
    const profiles = React.useMemo(() => targets.flatMap(target => target.profileRef ? [target.profileRef] : []), [targets]);
    const quotaViews = useConnectedServiceQuotaSnapshots(profiles, {
        fetchPolicy: params.fetchEnabled ? 'poll' : 'cache_only',
    });
    const recordIds = React.useMemo(() => [...new Set([
        ...knownRecordIds,
        ...targets.flatMap(target => target.metadataRecordIds ?? []),
    ])], [knownRecordIds, targets]);
    const nativeViews = useProviderAccountUsageSnapshots(recordIds, { fetchEnabled: params.fetchEnabled });
    const runtimeIssues = storage(useShallow(state => selectProviderUsageRuntimeIssuesForAccounts(state.sessions, targets)));
    // An account whose latest check failed shows its last reading; its pool may know more (see poolQuotaExhaustion).
    const unconfirmedReadings = React.useMemo(() => targets.flatMap((target): UnconfirmedReading[] => {
        const snapshot = target.profileRef ? quotaViews.snapshotsByKey[connectedServiceProfileKey(target.profileRef)] : null;
        const outOfDate = snapshot ? readConnectedServiceQuotaOutOfDate(snapshot) : null;
        return target.profileRef && outOfDate ? [{ serviceId: target.profileRef.serviceId, failedAtMs: outOfDate.failedAtMs }] : [];
    }), [targets, quotaViews.snapshotsByKey]);
    const poolGroupsByService = useUnconfirmedReadingPoolGroups(unconfirmedReadings);
    const poolExhaustions = React.useMemo(() => targets.map((target) => {
        const groups = target.profileRef ? poolGroupsByService.get(target.profileRef.serviceId) : undefined;
        return groups && target.profileRef ? selectAccountPoolQuotaExhaustion(groups, target.profileRef.profileId, nowServerMs()) : null;
    }), [targets, poolGroupsByService]);
    const limitLiftedAt = useEarliestLimitLift(runtimeIssues, poolExhaustions);

    return React.useMemo(() => targets.map((target, index) => {
        const profileKey = target.profileRef ? connectedServiceProfileKey(target.profileRef) : null;
        const quotaDisplaySnapshot = profileKey ? quotaViews.snapshotsByKey[profileKey] ?? null : null;
        const displaySnapshotSource = selectProviderUsageDisplaySnapshot({
            providerId: target.providerId,
            // Explicit native record ids select an account, rather than a session-local copy
            // of its figures. Every reader observes the same shared cache for that record.
            metadataRecordIds: target.metadataRecordIds?.length ? target.metadataRecordIds : recordIds,
            accountUsageSnapshotsByRecordId: nativeViews,
            connectedServiceProfileRef: target.profileRef,
            connectedServiceQuotaView: quotaDisplaySnapshot,
        });
        const gaugeSource = selectConnectedServiceSessionProviderUsageGaugeSource({
            providerId: target.providerId,
            connectedServiceSnapshot: displaySnapshotSource?.snapshot
                ? applyPoolQuotaExhaustion({
                    snapshot: displaySnapshotSource.snapshot,
                    exhaustion: poolExhaustions[index] ?? null,
                    nowMs: nowServerMs(),
                    label: t('agentInput.providerUsage.limitReached'),
                })
                : null,
            connectedServiceRefProvenance: displaySnapshotSource?.connectedServiceRefProvenance,
            runtimeIssue: runtimeIssues[index],
            sessionCheckNowSupported: target.sessionCheckNowSupported,
            recoveryCredits: target.recoveryCredits,
            nowMs: nowServerMs(),
        });
        return { profileRef: target.profileRef, profileKey, quotaDisplaySnapshot,
            displaySnapshotSource, gaugeSource, recordIds };
    }), [targets, quotaViews.snapshotsByKey, nativeViews, runtimeIssues, recordIds, limitLiftedAt, poolExhaustions]);
}

// Browsers fire a longer timeout at once; a longer wait re-arms from the cap.
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * A reported limit, or a pool's used-up time, stops counting at its reset time, which no store update announces. Re-render
 * once at the earliest pending reset so every reader drops it then, not at its next unrelated change.
 */
function useEarliestLimitLift(
    issues: readonly (SessionRuntimeIssueV1 | null)[],
    poolExhaustions: readonly (PoolQuotaExhaustion | null)[],
): number | null {
    const [liftedAt, setLiftedAt] = React.useState<number | null>(null);
    const resetTimes = [...issues.map((issue) => issue?.usageLimit?.resetAtMs), ...poolExhaustions.map((exhaustion) => exhaustion?.untilMs)];
    const nextResetAtMs = resetTimes.reduce<number | null>((earliest, resetAtMs) => (
        typeof resetAtMs === 'number' && resetAtMs > nowServerMs() && (earliest === null || resetAtMs < earliest)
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
