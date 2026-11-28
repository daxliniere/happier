import type { ProviderAccountUsageSnapshotV1 } from '@happier-dev/protocol';
import { buildNativeProviderAccountUsageSourceProfileId } from '@/daemon/connectedServices/accountUsage/nativeSourceIdentity';
import { buildConnectedServiceCredentialRecord, type ConnectedServiceCredentialRecordV1 } from '@happier-dev/protocol';

import { recordProviderAccountUsageSnapshotForSession } from '@/daemon/connectedServices/accountUsage/record';
import { logger } from '@/ui/logger';
import type { ProviderAccountUsagePersistenceScheduler } from '@/daemon/connectedServices/accountUsage/persistence';
import type { ProviderAccountUsageStore } from '@/daemon/connectedServices/accountUsage/store';
import { buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation } from '@/daemon/connectedServices/accountUsage/fromConnectedServiceQuotaObservation';
import { createDevinQuotaFetcher, readDevinLocalCredentials } from './quotaFetcher';

const POLL_INTERVAL_MS = 5 * 60_000;

export type DevinUsagePollSession = Readonly<{ sessionId: string }>;

export function selectDevinUsagePollSessions<T extends Readonly<{ happySessionId?: unknown }>>(params: Readonly<{
  children: readonly T[];
  isDevinSession: (child: T) => boolean;
}>): readonly DevinUsagePollSession[] {
  return params.children.flatMap((child) => {
    const sessionId = typeof child.happySessionId === 'string' ? child.happySessionId.trim() : '';
    return sessionId && params.isDevinSession(child) ? [{ sessionId }] : [];
  });
}

export async function fetchCurrentDevinUsageSnapshot(input: Readonly<{
  env: NodeJS.ProcessEnv;
  now: number;
  signal: AbortSignal;
  staleAfterMs?: number;
}>): Promise<ProviderAccountUsageSnapshotV1 | null> {
  const local = await readDevinLocalCredentials(input.env);
  if (!local) return null;
  const staleAfterMs = input.staleAfterMs ?? POLL_INTERVAL_MS;
  const fetcher = createDevinQuotaFetcher({ env: input.env, staleAfterMs });
  // The credential file does not store the user id. Query first; the response supplies the
  // canonical account identity used by the PAU record.
  const provisional = buildConnectedServiceCredentialRecord({
    now: input.now,
    serviceId: 'devin',
    profileId: buildNativeProviderAccountUsageSourceProfileId({ kind: 'providerSubject', providerId: 'devin', material: 'local-devin' }),
    kind: 'token',
    token: { token: local.token, providerAccountId: null, providerEmail: null },
  });
  const quota = await fetcher.fetch({
    record: {
      ...provisional,
      token: { ...provisional.token!, raw: { apiServerUrl: local.apiServerUrl } },
    } as ConnectedServiceCredentialRecordV1,
    now: input.now,
    signal: input.signal,
  });
  return quota ? buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation({ snapshot: quota, observedAtMs: input.now }) : null;
}

/**
 * Devin has no stable quota event on its ACP session stream. Mirror the OpenCode ownership model:
 * active sessions publish their provider's native account usage record ids in metadata, while the
 * shared daemon quota coordinator owns subsequent refresh.
 */
export function createDevinUsageLimitsPoller(params: Readonly<{
  getSessions: () => readonly DevinUsagePollSession[];
  getChildren: () => readonly unknown[];
  store: Pick<ProviderAccountUsageStore, 'recordSnapshot' | 'resolveRecordId'>;
  persistence: Pick<ProviderAccountUsagePersistenceScheduler, 'recordInBandSnapshot'> | null;
  publishRecordId: (input: Readonly<{ sessionId: string; recordId: string }>) => Promise<void>;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  fetchSnapshot?: (input: Readonly<{ now: number; signal: AbortSignal }>) => Promise<ProviderAccountUsageSnapshotV1 | null>;
}>): () => Promise<void> {
  const now = params.now ?? Date.now;
  const env = params.env ?? process.env;
  const fetchSnapshot = params.fetchSnapshot ?? ((input: Readonly<{ now: number; signal: AbortSignal }>) => fetchCurrentDevinUsageSnapshot({
    env,
    now: input.now,
    signal: input.signal,
  }));
  let lastFetchAt: number | null = null;
  let lastSnapshot: ProviderAccountUsageSnapshotV1 | null = null;
  let inFlight: Promise<void> | null = null;
  const recordedSnapshotKeyBySessionId = new Map<string, string>();
  const publicationAttemptedRecordIdBySessionId = new Map<string, string>();
  const publishedRecordIdBySessionId = new Map<string, string>();
  const publishRecordId: typeof params.publishRecordId = async (input) => {
    if (publishedRecordIdBySessionId.get(input.sessionId) === input.recordId) return;
    publicationAttemptedRecordIdBySessionId.set(input.sessionId, input.recordId);
    await params.publishRecordId(input);
    publishedRecordIdBySessionId.set(input.sessionId, input.recordId);
  };

  return async () => {
    const active = inFlight;
    if (active) return await active;
    const work = (async () => {
      const currentTime = now();
      const sessionIds = [...new Set(params.getSessions().map((session) => session.sessionId.trim()).filter(Boolean))];
      if (sessionIds.length === 0) return;

      let snapshot = lastSnapshot;
      if (lastFetchAt === null || currentTime - lastFetchAt >= POLL_INTERVAL_MS) {
        lastFetchAt = currentTime;
        const fetched = await fetchSnapshot({ now: currentTime, signal: AbortSignal.timeout(15_000) });
        if (fetched) {
          snapshot = fetched;
          lastSnapshot = fetched;
        }
      }
      if (!snapshot) return;

      const activeSessionIds = new Set(sessionIds);
      for (const sessionId of recordedSnapshotKeyBySessionId.keys()) {
        if (!activeSessionIds.has(sessionId)) {
          recordedSnapshotKeyBySessionId.delete(sessionId);
          publicationAttemptedRecordIdBySessionId.delete(sessionId);
          publishedRecordIdBySessionId.delete(sessionId);
        }
      }
      const snapshotKey = `${snapshot.recordId}\u0000${snapshot.fetchedAtMs}`;
      await Promise.all(sessionIds.map(async (sessionId) => {
        if (recordedSnapshotKeyBySessionId.get(sessionId) === snapshotKey) {
          const publicationAttempted = publicationAttemptedRecordIdBySessionId.get(sessionId) === snapshot.recordId;
          const publicationSucceeded = publishedRecordIdBySessionId.get(sessionId) === snapshot.recordId;
          if (publicationAttempted && !publicationSucceeded) {
            void publishRecordId({ sessionId, recordId: snapshot.recordId }).catch(() => {});
          }
          return;
        }
        const result = await recordProviderAccountUsageSnapshotForSession({
          getChildren: params.getChildren,
          store: params.store,
          persistence: params.persistence,
          publishRecordId,
          sourceProviderAccountId: snapshot.recordKey.accountSubjectId,
          sessionId,
          snapshot,
        });
        if (result.status !== 'session_not_found' && result.status !== 'credential_fingerprint_mismatch') {
          recordedSnapshotKeyBySessionId.set(sessionId, snapshotKey);
        }
      }));
    })().catch((error) => {
      // Quota telemetry must never interfere with daemon or provider-session work.
      logger.debug('[Devin] Provider usage polling failed (non-fatal)', error);
    }).finally(() => {
      inFlight = null;
    });
    inFlight = work;
    await work;
  };
}
