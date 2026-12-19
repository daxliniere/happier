import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-test-renderer';
import { AccountProfileSchema, type ConnectedServiceQuotaSnapshotV1 } from '@happier-dev/protocol';
import { renderHook, standardCleanup } from '@/dev/testkit';
import { storage } from '@/sync/domains/state/storageStore';
import { useProviderUsageGauge } from '@/hooks/server/connectedServices/useProviderUsageGauge';
import { useConnectedServiceQuotaGauges } from '@/hooks/server/connectedServices/useConnectedServiceQuotaGauges';
import { useProviderUsageSources } from '@/hooks/server/connectedServices/useProviderUsageSources';
import { useProviderUsageGauges } from './useProviderUsageGauges';

// Display configuration is independent of sign-in/network activity in this test.
const auth = vi.hoisted(() => ({ credentials: { token: 'test', secret: 'test' } }));
vi.mock('@/auth/context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/server/useFeatureEnabled', () => ({ useFeatureEnabled: () => true }));
vi.mock('@/hooks/server/connectedServices/useProviderAccountUsageSnapshots', () => ({
    useProviderAccountUsageSnapshots: () => ({}),
}));
// System boundaries: the polled quota readings and the pool list request.
const quotaSnapshots: { current: Record<string, ConnectedServiceQuotaSnapshotV1> } = { current: {} };
vi.mock('@/hooks/server/connectedServices/useConnectedServiceQuotaSnapshots', () => ({
    useConnectedServiceQuotaSnapshots: () => ({ snapshotsByKey: quotaSnapshots.current }),
}));
const listGroups = vi.hoisted(() => vi.fn());
vi.mock('@/sync/api/account/apiConnectedServiceAuthGroupsV3', () => ({ listConnectedServiceAuthGroupsV3: listGroups }));

afterEach(() => { quotaSnapshots.current = {}; listGroups.mockReset(); standardCleanup(); });

const connected = AccountProfileSchema.parse({ id: 'account', connectedServicesV2: [{
    serviceId: 'claude-subscription', profiles: [{ profileId: 'work', status: 'connected' }],
}] }).connectedServicesV2;

function reading(patch: Partial<ConnectedServiceQuotaSnapshotV1>, fetchedAt: number): ConnectedServiceQuotaSnapshotV1 {
    return {
        v: 1, serviceId: 'claude-subscription', profileId: 'work', providerId: 'claude', fetchedAt, staleAfterMs: 1_800_000,
        planLabel: null, accountLabel: null,
        meters: [{ meterId: 'weekly', label: 'Weekly', used: null, limit: null, unit: 'unknown', utilizationPct: 89,
            remainingPct: 11, resetsAt: Date.now() + 5 * 3_600_000, status: 'ok', details: {} }],
        ...patch,
    };
}

async function renderHud() {
    return await renderHook(() => ({
        header: useProviderUsageGauges({ agentIds: ['claude'], accountProfileConnectedServicesV2: connected,
            windowMode: 'most_constrained', fetchEnabled: true }),
        composer: useProviderUsageGauge({ providerId: 'claude', modelId: null,
            profileRef: { serviceId: 'claude-subscription', profileId: 'work', provenance: 'connected_binding_profile' } }),
    }));
}

describe('a ring whose reading could not be confirmed', () => {
    it('shows the same account exhaustion in the connected account picker', async () => {
        const now = Date.now();
        quotaSnapshots.current = {
            'claude-subscription/work': reading({ evidence: { kind: 'provider_http', status: 429, observedAtMs: now - 200 } }, now - 600),
        };
        listGroups.mockResolvedValue([{ members: [{
            profileId: 'work', updatedAt: now - 100, state: { quotaExhaustedUntilMs: now + 3_600_000 },
        }] }]);
        const hook = await renderHook(() => useConnectedServiceQuotaGauges([{ serviceId: 'claude-subscription', profileId: 'work' }]));
        expect(hook.getCurrent()['claude-subscription/work']?.remainingPct).toBe(0);
        await hook.unmount();
    });

    it('does not let a failed check affect a healthy profile of the same service', async () => {
        const now = Date.now();
        const work = { serviceId: 'claude-subscription', profileId: 'work', provenance: 'connected_binding_profile' } as const;
        const other = { ...work, profileId: 'other' };
        quotaSnapshots.current = {
            'claude-subscription/work': reading({ evidence: { kind: 'provider_http', status: 429, observedAtMs: now - 200 } }, now - 600),
            'claude-subscription/other': reading({ profileId: 'other' }, now - 400),
        };
        listGroups.mockResolvedValue([{ members: [work, other].map(({ profileId }) => ({
            profileId, updatedAt: now - 100, state: { quotaExhaustedUntilMs: now + 3_600_000, lastObservedAtMs: now - 100 },
        })) }]);
        const hook = await renderHook((fetchEnabled: boolean) => useProviderUsageSources({
            fetchEnabled, connectedServices: connected,
            requests: [work, other].map(profileRef => ({ providerId: 'claude', profileRef })),
        }), { initialProps: false });
        await act(async () => { await Promise.resolve(); });
        expect(listGroups).not.toHaveBeenCalled();
        await hook.rerender(true);
        expect(hook.getCurrent()[0]?.gaugeSource?.snapshot.meters).toHaveLength(2);
        expect(hook.getCurrent()[1]?.gaugeSource?.snapshot.meters).toHaveLength(1);
        await hook.rerender(false);
        expect(hook.getCurrent()[0]?.gaugeSource?.snapshot.meters).toHaveLength(2);
        expect(listGroups).toHaveBeenCalledTimes(1);
        await hook.unmount();
    });

    it('shows the account as used up when its pool says so, and asks the pool only for such accounts', async () => {
        const previous = storage.getState();
        const nowMs = Date.now();
        storage.setState({ isDataReady: true, sessions: {} });
        listGroups.mockResolvedValue([{ members: [{ profileId: 'work', updatedAt: nowMs - 1_000,
            state: { quotaExhaustedUntilMs: nowMs + 2 * 3_600_000, lastObservedAtMs: nowMs - 60_000 } }] }]);
        try {
            // Healthy reading: nothing to confirm, so the pool is not asked.
            quotaSnapshots.current = { 'claude-subscription/work': reading({}, nowMs - 600_000) };
            const healthy = await renderHud();
            await act(async () => { await Promise.resolve(); });
            expect(healthy.getCurrent().header.gauges.get('claude')?.remainingPct).toBe(11);
            expect(healthy.getCurrent().composer.gauge?.remainingPct).toBe(11);
            expect(listGroups).not.toHaveBeenCalled();
            await healthy.unmount();

            // The latest check failed after the reading: the pool's newer report wins.
            quotaSnapshots.current = { 'claude-subscription/work': reading(
                { evidence: { kind: 'provider_http', status: 429, observedAtMs: nowMs - 120_000 } }, nowMs - 3_600_000) };
            const failing = await renderHud();
            await act(async () => { await Promise.resolve(); await Promise.resolve(); });
            // One ask per surface that shows the account, once for this failure.
            expect(listGroups).toHaveBeenCalledTimes(2);
            expect(failing.getCurrent().header.gauges.get('claude')?.remainingPct).toBe(0);
            expect(failing.getCurrent().composer.gauge?.remainingPct).toBe(0);
            await failing.unmount();
        } finally { storage.setState(previous); }
    });
});
