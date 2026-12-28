import axios from 'axios';
import { randomUUID } from 'node:crypto';

import {
  ConnectedServiceUxDiagnosticV1Schema,
  isConnectedServiceUxDiagnosticSpawnErrorDetail,
  type SessionRuntimeIssueV1,
  type SessionTurnMutationV1,
  type SpawnSessionResult,
} from '@happier-dev/protocol';

import { createSessionTurnMutation } from '@/api/session/mutations/sessionMutationTypes';
import { configuration } from '@/configuration';
import { resolveServerHttpBaseUrl } from '@/session/transport/http/serverHttpBaseUrl';
import { logger } from '@/ui/logger';

/**
 * A spawn-preflight refusal happens before any runner exists, so the turn-lifecycle
 * machinery that normally writes `lastRuntimeIssue` never runs. Without a persisted
 * issue the session's queued messages only know "runtime unreachable" and wait
 * forever. This records the connected-service diagnostic as a session-owned failed
 * turn (begin + fail), the same shape `failTurn({ allocateWhenIdle: true })` uses
 * for session-scoped failures, so every client can show the real reason.
 */

// Auto-retry loops (recovery scheduler, pending activation) can re-refuse the same
// spawn repeatedly; one persisted issue per episode is enough.
const RECENT_ISSUE_DEDUPE_WINDOW_MS = 5 * 60_000;
const recentIssueKeys = new Map<string, number>();

export function resetConnectedServiceSpawnFailureIssueDedupeForTests(): void {
  recentIssueKeys.clear();
}

function pruneRecentIssueKeys(nowMs: number): void {
  for (const [key, recordedAtMs] of recentIssueKeys.entries()) {
    if (nowMs - recordedAtMs > RECENT_ISSUE_DEDUPE_WINDOW_MS) {
      recentIssueKeys.delete(key);
    }
  }
}

async function postSessionTurnMutation(params: Readonly<{
  token: string;
  baseUrl: string;
  mutation: SessionTurnMutationV1;
}>): Promise<void> {
  const response = await axios.post(
    `${params.baseUrl}/v1/sessions/${encodeURIComponent(params.mutation.sessionId)}/turns/mutations`,
    params.mutation,
    {
      headers: {
        Authorization: `Bearer ${params.token}`,
        'Content-Type': 'application/json',
      },
      timeout: configuration.sessionControlHttpTimeoutMs,
    },
  );
  const data = response?.data as Record<string, unknown> | undefined;
  if (data && data.applied === false) {
    logger.debug('[DAEMON RUN] Session turn mutation for spawn failure was not applied', {
      sessionId: params.mutation.sessionId,
      action: params.mutation.action,
      decision: typeof data.reason === 'string' ? data.reason : undefined,
    });
  }
}

export async function recordConnectedServiceSpawnFailureRuntimeIssue(params: Readonly<{
  token: string;
  sessionId: string;
  result: Extract<SpawnSessionResult, { type: 'error' }>;
}>): Promise<void> {
  const token = typeof params.token === 'string' ? params.token.trim() : '';
  const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
  if (!token || !sessionId) return;
  if (!isConnectedServiceUxDiagnosticSpawnErrorDetail(params.result.errorDetail)) return;
  const parsed = ConnectedServiceUxDiagnosticV1Schema.safeParse(params.result.errorDetail.uxDiagnostic);
  if (!parsed.success) return;
  const diagnostic = parsed.data;

  const nowMs = Date.now();
  pruneRecentIssueKeys(nowMs);
  const dedupeKey = [
    sessionId,
    diagnostic.code,
    diagnostic.serviceId ?? '',
    diagnostic.profileId ?? '',
  ].join('|');
  const lastRecordedAtMs = recentIssueKeys.get(dedupeKey);
  if (lastRecordedAtMs !== undefined && nowMs - lastRecordedAtMs < RECENT_ISSUE_DEDUPE_WINDOW_MS) {
    return;
  }
  recentIssueKeys.set(dedupeKey, nowMs);

  const turnId = `session-turn:${randomUUID()}`;
  const provider = diagnostic.agentId ?? diagnostic.providerId ?? null;
  const issue: SessionRuntimeIssueV1 = {
    v: 1,
    scope: 'primary_session',
    status: 'failed',
    code: diagnostic.code,
    source: 'auth_error',
    occurredAt: nowMs,
    ...(provider ? { provider } : {}),
    sanitizedPreview: `Session could not start: ${diagnostic.code}`,
  };
  const beginMutation = createSessionTurnMutation({
    sessionId,
    action: 'begin',
    turnId,
    provider,
    observedAt: nowMs,
  });
  const failMutation = createSessionTurnMutation({
    sessionId,
    action: 'fail',
    turnId,
    provider,
    issue,
    observedAt: nowMs,
  });

  const baseUrl = resolveServerHttpBaseUrl();
  try {
    await postSessionTurnMutation({ token, baseUrl, mutation: beginMutation });
    await postSessionTurnMutation({ token, baseUrl, mutation: failMutation });
  } catch (error) {
    logger.debug('[DAEMON RUN] Failed to persist connected-service spawn failure as session runtime issue', {
      sessionId,
      code: diagnostic.code,
      error,
    });
  }
}
