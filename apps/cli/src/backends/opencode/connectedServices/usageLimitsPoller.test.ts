import { buildProviderAccountUsageRecordId, ProviderAccountUsageSnapshotV1Schema, type ProviderAccountUsageSnapshotV1 } from '@happier-dev/protocol';
import { describe, expect, it, vi } from 'vitest';

import { createProviderAccountUsageStore } from '@/daemon/connectedServices/accountUsage/store';

import { createOpenCodeUsageLimitsPoller } from './usageLimitsPoller';

function snapshot(accountSubjectId = 'workspace-123', observedAtMs = 1_000): ProviderAccountUsageSnapshotV1 {
  const recordKey = {
    providerId: 'opencode',
    accountSubjectId,
    subjectKind: 'account' as const,
    quotaScope: 'account' as const,
  };
  return ProviderAccountUsageSnapshotV1Schema.parse({
    v: 1,
    recordId: buildProviderAccountUsageRecordId(recordKey),
    recordKey,
    providerId: 'opencode',
    accountSubject: { kind: 'providerSubject', id: accountSubjectId },
    observedAtMs,
    fetchedAtMs: observedAtMs,
    staleAfterMs: 60_000,
    source: 'providerHttp',
    confidence: 'confirmed',
    state: 'loaded_data',
    planLabel: 'OpenCode Go',
    accountLabel: 'OpenCode workspace',
    meters: [{
      meterId: 'weekly', label: 'Weekly', used: 9, limit: 100, remaining: 91, remainingPct: 91,
      usedPct: 9, unit: 'unknown', utilizationPct: 9, resetsAt: null, status: 'ok', details: {},
    }],
  });
}

function createPollerHarness(params?: Readonly<{
  fetchSnapshot?: ReturnType<typeof vi.fn>;
  publishRecordId?: ReturnType<typeof vi.fn>;
}>) {
  const activeSessions = [{ sessionId: 'session-1', directory: '/workspace' }];
  const publishRecordId = params?.publishRecordId ?? vi.fn(async () => {});
  const fetchSnapshot = params?.fetchSnapshot ?? vi.fn(async () => snapshot());
  let now = 10_000_000;
  const poll = createOpenCodeUsageLimitsPoller({
    getSessions: () => activeSessions,
    getChildren: () => activeSessions.map(({ sessionId }) => ({ happySessionId: sessionId })),
    store: createProviderAccountUsageStore(),
    persistence: { recordInBandSnapshot: vi.fn(async () => ({ status: 'already_persisted' as const, reason: 'test' })) },
    publishRecordId,
    fetchSnapshot,
    now: () => now,
  });
  return { poll, publishRecordId, fetchSnapshot, advancePollInterval: () => { now += 5 * 60_000; } };
}

describe('createOpenCodeUsageLimitsPoller', () => {
  it('publishes an unchanged usage record reference only once per session', async () => {
    const { poll, publishRecordId, advancePollInterval } = createPollerHarness();

    await poll();
    await vi.waitFor(() => expect(publishRecordId).toHaveBeenCalledTimes(1));

    advancePollInterval();
    await poll();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(publishRecordId).toHaveBeenCalledTimes(1);
  });

  it('retries publication after a failed metadata write', async () => {
    const publishRecordId = vi.fn()
      .mockRejectedValueOnce(new Error('metadata write failed'))
      .mockResolvedValue(undefined);
    const { poll, advancePollInterval } = createPollerHarness({ publishRecordId });

    await poll();
    await vi.waitFor(() => expect(publishRecordId).toHaveBeenCalledTimes(1));
    advancePollInterval();
    await poll();

    await vi.waitFor(() => expect(publishRecordId).toHaveBeenCalledTimes(2));
  });

  it('never reads the local Go key for a session bound to a connected OpenCode Console profile', async () => {
    const fetchSnapshot = vi.fn(async (_input: Readonly<{ directory: string; env?: NodeJS.ProcessEnv | null }>) => null);
    const poll = createOpenCodeUsageLimitsPoller({
      getSessions: () => [
        { sessionId: 'native', directory: '/a' },
        { sessionId: 'connected', directory: '/b', usesConnectedConsoleProfile: true },
      ],
      getChildren: () => [],
      store: createProviderAccountUsageStore(),
      persistence: null,
      publishRecordId: vi.fn(async () => {}),
      fetchSnapshot,
      now: () => 10_000_000,
    });

    await poll();

    const envBySession = new Map(fetchSnapshot.mock.calls.map(([input]) => [input.directory, input.env]));
    expect(envBySession.get('/a')).toBeUndefined();
    expect(envBySession.get('/b')).toBeNull();
  });
});
