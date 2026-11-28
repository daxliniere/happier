import { buildProviderAccountUsageRecordId, ProviderAccountUsageSnapshotV1Schema, type ProviderAccountUsageSnapshotV1 } from '@happier-dev/protocol';
import { describe, expect, it, vi } from 'vitest';

import { createProviderAccountUsageStore } from '@/daemon/connectedServices/accountUsage/store';

import { createDevinUsageLimitsPoller, selectDevinUsagePollSessions } from './usagePoller';

function snapshot(accountSubjectId = 'user-123', observedAtMs = 1_000): ProviderAccountUsageSnapshotV1 {
  const recordKey = {
    providerId: 'devin',
    accountSubjectId,
    subjectKind: 'account' as const,
    quotaScope: 'account' as const,
  };
  return ProviderAccountUsageSnapshotV1Schema.parse({
    v: 1,
    recordId: buildProviderAccountUsageRecordId(recordKey),
    recordKey,
    providerId: 'devin',
    accountSubject: { kind: 'providerSubject', id: accountSubjectId },
    observedAtMs,
    fetchedAtMs: observedAtMs,
    staleAfterMs: 60_000,
    source: 'providerHttp',
    confidence: 'confirmed',
    state: 'loaded_data',
    planLabel: 'Max',
    accountLabel: 'devin@example.com',
    meters: [{
      meterId: 'weekly', label: 'Weekly', used: 9, limit: 100, remaining: 91, remainingPct: 91,
      usedPct: 9, unit: 'unknown', utilizationPct: 9, resetsAt: null, status: 'ok', details: {},
    }],
  });
}

describe('selectDevinUsagePollSessions', () => {
  it('includes a reported terminal-started Devin session without spawn options', () => {
    expect(selectDevinUsagePollSessions({
      children: [{ happySessionId: 'session-1' }],
      isDevinSession: () => true,
    })).toEqual([{ sessionId: 'session-1' }]);
  });
});

describe('createDevinUsageLimitsPoller', () => {
  it('records and publishes one account snapshot for active Devin sessions once per poll interval', async () => {
    const usage = snapshot();
    const publishRecordId = vi.fn(async () => {});
    const store = createProviderAccountUsageStore();
    const recordInBandSnapshot = vi.fn(async () => ({ status: 'already_persisted' as const, reason: 'test' }));
    const refreshed = snapshot('user-123', 2_000);
    const changedAccount = snapshot('user-456', 3_000);
    const fetchSnapshot = vi.fn()
      .mockResolvedValueOnce(usage)
      .mockResolvedValueOnce(refreshed)
      .mockResolvedValue(changedAccount);
    let now = 10_000_000;
    const activeSessions = [{ sessionId: 'session-1' }, { sessionId: 'session-2' }];
    const poll = createDevinUsageLimitsPoller({
      getSessions: () => activeSessions,
      getChildren: () => activeSessions.map(({ sessionId }) => ({ happySessionId: sessionId })),
      store,
      persistence: { recordInBandSnapshot },
      publishRecordId,
      fetchSnapshot,
      now: () => now,
    });

    await poll();
    expect(store.resolveRecordId(usage.recordId)).toMatchObject({ recordId: usage.recordId, providerId: 'devin' });
    expect(fetchSnapshot).toHaveBeenCalledTimes(1);
    expect(publishRecordId).toHaveBeenCalledWith({ sessionId: 'session-1', recordId: usage.recordId });
    expect(publishRecordId).toHaveBeenCalledWith({ sessionId: 'session-2', recordId: usage.recordId });

    await poll();
    expect(fetchSnapshot).toHaveBeenCalledTimes(1);
    expect(publishRecordId).toHaveBeenCalledTimes(2);
    now += 5 * 60_000;
    await poll();
    expect(fetchSnapshot).toHaveBeenCalledTimes(2);
    expect(recordInBandSnapshot).toHaveBeenCalledTimes(4);
    expect(publishRecordId).toHaveBeenCalledTimes(2);

    activeSessions.push({ sessionId: 'session-3' });
    await poll();
    expect(publishRecordId).toHaveBeenCalledTimes(3);
    expect(publishRecordId).toHaveBeenCalledWith({ sessionId: 'session-3', recordId: usage.recordId });

    now += 5 * 60_000;
    await poll();
    expect(fetchSnapshot).toHaveBeenCalledTimes(3);
    expect(publishRecordId).toHaveBeenCalledTimes(6);
    expect(publishRecordId).toHaveBeenCalledWith({ sessionId: 'session-1', recordId: changedAccount.recordId });
    expect(publishRecordId).toHaveBeenCalledWith({ sessionId: 'session-2', recordId: changedAccount.recordId });
    expect(publishRecordId).toHaveBeenCalledWith({ sessionId: 'session-3', recordId: changedAccount.recordId });
  });

  it('does not publish an unchanged snapshot before its first persistence confirmation', async () => {
    const first = snapshot('user-123', 1_000);
    const publishRecordId = vi.fn(async () => {});
    const fetchSnapshot = vi.fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValue(null);
    let now = 10_000_000;
    const poll = createDevinUsageLimitsPoller({
      getSessions: () => [{ sessionId: 'session-1' }],
      getChildren: () => [{ happySessionId: 'session-1' }],
      store: createProviderAccountUsageStore(),
      persistence: { recordInBandSnapshot: vi.fn(async () => ({ status: 'enqueued' as const, enqueue: 'accepted' as const })) },
      publishRecordId,
      fetchSnapshot,
      now: () => now,
    });

    await poll();
    now += 5 * 60_000;
    await poll();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(publishRecordId).not.toHaveBeenCalled();
  });

  it('retries session metadata publication after a failed publish attempt even when the snapshot is unchanged', async () => {
    const first = snapshot('user-123', 1_000);
    const publishRecordId = vi.fn()
      .mockRejectedValueOnce(new Error('metadata write failed'))
      .mockResolvedValue(undefined);
    const fetchSnapshot = vi.fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValue(null);
    let now = 10_000_000;
    const poll = createDevinUsageLimitsPoller({
      getSessions: () => [{ sessionId: 'session-1' }],
      getChildren: () => [{ happySessionId: 'session-1' }],
      store: createProviderAccountUsageStore(),
      persistence: { recordInBandSnapshot: vi.fn(async () => ({ status: 'already_persisted' as const, reason: 'test' })) },
      publishRecordId,
      fetchSnapshot,
      now: () => now,
    });

    await poll();
    await vi.waitFor(() => expect(publishRecordId).toHaveBeenCalledTimes(1));

    now += 5 * 60_000;
    await poll();
    await vi.waitFor(() => expect(publishRecordId).toHaveBeenCalledTimes(2));
    expect(publishRecordId).toHaveBeenLastCalledWith({ sessionId: 'session-1', recordId: first.recordId });

    now += 5 * 60_000;
    await poll();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(publishRecordId).toHaveBeenCalledTimes(2);
  });
});
