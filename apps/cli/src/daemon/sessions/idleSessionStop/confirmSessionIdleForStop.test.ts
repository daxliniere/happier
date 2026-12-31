import { describe, expect, it } from 'vitest';

import { ConnectedServiceAuthGroupGenerationConflictError } from '@/api/connectedServices/connectedServiceCredentialApi';
import { RuntimeAuthRecoveryScheduler } from '@/daemon/connectedServices/runtimeAuth/RuntimeAuthRecoveryScheduler';
import { TemporaryThrottleRecoveryScheduler } from '@/daemon/connectedServices/temporaryThrottle/TemporaryThrottleRecoveryScheduler';

import type { Credentials } from '@/persistence';
import { confirmSessionIdleForStop, hasPendingDaemonRecovery } from './confirmSessionIdleForStop';

const credentials = { token: 'token' } as unknown as Credentials;

function idleRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 's1',
    active: true,
    archivedAt: null,
    encryptionMode: 'plain',
    latestTurnStatus: 'completed',
    pendingPermissionRequestCount: 0,
    pendingUserActionRequestCount: 0,
    pendingCount: 0,
    agentState: JSON.stringify({ requests: {} }),
    ...overrides,
  };
}

async function confirm(row: Record<string, unknown> | null) {
  return await confirmSessionIdleForStop({
    credentials,
    sessionId: 's1',
    fetchSessionById: async () => row as never,
  });
}

describe('confirmSessionIdleForStop', () => {
  it('confirms an active, unarchived session with a settled turn and nothing pending', async () => {
    expect(await confirm(idleRow())).toBe(true);
  });

  it('refuses while a turn is in progress', async () => {
    expect(await confirm(idleRow({ latestTurnStatus: 'in_progress' }))).toBe(false);
  });

  it('refuses while queued user input or a pending request is waiting', async () => {
    expect(await confirm(idleRow({ pendingCount: 2 }))).toBe(false);
    expect(await confirm(idleRow({ pendingPermissionRequestCount: 1 }))).toBe(false);
  });

  it('refuses while a local user controls the session or the agent state has pending requests', async () => {
    expect(await confirm(idleRow({ agentState: JSON.stringify({ controlledByUser: true }) }))).toBe(false);
    expect(await confirm(idleRow({ agentState: JSON.stringify({ requests: { r1: {} } }) }))).toBe(false);
  });

  it('refuses while a usage-limit recovery is pending, because Stop would cancel the automatic resume', async () => {
    const recovery = (status: string) => JSON.stringify({
      sessionUsageLimitRecoveryV1: {
        v: 1, status, issueFingerprint: 'f', armedAtMs: 1, resetAtMs: null, nextCheckAtMs: null,
        attemptCount: 0, maxAttempts: 3, lastProbeError: null, selectedAuth: { kind: 'default' },
      },
    });
    for (const status of ['armed', 'waiting', 'checking', 'paused']) {
      expect(await confirm(idleRow({ metadata: recovery(status) }))).toBe(false);
    }
    expect(await confirm(idleRow({ metadata: recovery('cancelled') }))).toBe(true);
    expect(await confirm(idleRow({ metadata: JSON.stringify({ path: '/x' }) }))).toBe(true);
  });

  it('refuses while the daemon holds another automatic recovery for the session, including one that starts during the read', async () => {
    expect(await confirmSessionIdleForStop({
      credentials,
      sessionId: 's1',
      fetchSessionById: async () => idleRow() as never,
      hasPendingDaemonRecovery: () => true,
    })).toBe(false);
    let recoveryPending = false;
    expect(await confirmSessionIdleForStop({
      credentials,
      sessionId: 's1',
      fetchSessionById: async () => {
        recoveryPending = true;
        return idleRow() as never;
      },
      hasPendingDaemonRecovery: () => recoveryPending,
    })).toBe(false);
  });

  it('refuses agent state it cannot read', async () => {
    expect(await confirm(idleRow({ agentState: '{' }))).toBe(false);
    expect(await confirm(idleRow({ agentState: '"text"' }))).toBe(false);
    // A well-formed object with a malformed `requests` field must not collapse to zero pending.
    expect(await confirm(idleRow({ agentState: JSON.stringify({ requests: 'pending' }) }))).toBe(false);
    expect(await confirm(idleRow({ agentState: JSON.stringify({ requests: [{}] }) }))).toBe(false);
    expect(await confirm(idleRow({ agentState: JSON.stringify({ controlledByUser: 'yes' }) }))).toBe(false);
    expect(await confirm(idleRow({ agentState: JSON.stringify({}) }))).toBe(true);
  });

  it('refuses archived, inactive, missing or unreadable sessions', async () => {
    expect(await confirm(idleRow({ archivedAt: 1 }))).toBe(false);
    expect(await confirm(idleRow({ active: false }))).toBe(false);
    expect(await confirm(null)).toBe(false);
    expect(await confirm(idleRow({ latestTurnStatus: undefined }))).toBe(false);
  });
});

describe('why a session is kept running', () => {
  it('reports the reason for each refusal, and nothing when the session may stop', async () => {
    const cases: ReadonlyArray<readonly [string | null, Record<string, unknown> | null, boolean?]> = [
      [null, idleRow()],
      ['daemon_recovery', idleRow(), true],
      ['session_not_found', null],
      ['inactive_or_archived', idleRow({ archivedAt: 1 })],
      ['turn_state_unknown', idleRow({ latestTurnStatus: null })],
      ['turn_or_input_pending', idleRow({ pendingCount: 1 })],
      ['usage_limit_recovery', idleRow({ metadata: JSON.stringify({ sessionUsageLimitRecoveryV1: { status: 'waiting' } }) })],
      ['agent_state_unreadable', idleRow({ agentState: '[]' })],
      ['request_pending_or_local_control', idleRow({ agentState: JSON.stringify({ controlledByUser: true }) })],
    ];
    for (const [reason, row, daemonRecovery] of cases) {
      const reported: string[] = [];
      await confirmSessionIdleForStop({
        credentials,
        sessionId: 's1',
        fetchSessionById: async () => row as never,
        hasPendingDaemonRecovery: () => daemonRecovery === true,
        onKept: (kept) => reported.push(kept),
      });
      expect(reported).toEqual(reason === null ? [] : [reason]);
    }
  });
});

describe('hasPendingDaemonRecovery', () => {
  it('counts a sign-in recovery only while it is still pending, not once it is cancelled', async () => {
    const runtimeAuth = new RuntimeAuthRecoveryScheduler({
      nowMs: () => 1_000,
      jitterMs: () => 0,
      recover: async () => ({ status: 'credential_refreshed' as const }),
    });
    const temporaryThrottle = new TemporaryThrottleRecoveryScheduler({ nowMs: () => 1_000 });
    const pending = () => hasPendingDaemonRecovery('s1', { temporaryThrottle, runtimeAuth });
    try {
      expect(pending()).toBe(false);
      await runtimeAuth.enqueueHandlerFailure({
        sessionId: 's1',
        classification: {
          kind: 'usage_limit', serviceId: 'openai-codex', profileId: 'primary', groupId: 'team',
          resetsAtMs: null, planType: null, rateLimits: null, source: 'structured_provider_error',
        } as never,
        switchesThisTurn: 0,
        error: new ConnectedServiceAuthGroupGenerationConflictError(2),
      });
      expect(pending()).toBe(true);
      await runtimeAuth.cancel({ sessionId: 's1' });
      expect(runtimeAuth.readForSession('s1')[0]?.status).toBe('cancelled');
      expect(pending()).toBe(false);
    } finally {
      runtimeAuth.dispose();
      temporaryThrottle.dispose();
    }
  });

  it('counts a throttle retry only while one is scheduled or running', () => {
    const record = (status: string) => ({
      v: 1, status, issueFingerprint: 'f', armedAtMs: 1, nextRetryAtMs: null, retryAfterMs: null,
      resetAtMs: null, attemptCount: 1, maxAttempts: 3, lastError: null,
    });
    for (const [status, expected] of [
      ['waiting', true], ['checking', true], ['cancelled', false], ['exhausted', false], ['awaiting_outcome', false],
    ] as const) {
      const temporaryThrottle = new TemporaryThrottleRecoveryScheduler({
        nowMs: () => 1_000,
        store: { read: () => record(status), write: () => {} },
      });
      try {
        expect([status, hasPendingDaemonRecovery('s1', { temporaryThrottle, runtimeAuth: null })])
          .toEqual([status, expected]);
      } finally {
        temporaryThrottle.dispose();
      }
    }
  });
});
