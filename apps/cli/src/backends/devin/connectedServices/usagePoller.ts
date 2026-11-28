import type { ProviderAccountUsageSnapshotV1 } from '@happier-dev/protocol';
import { buildNativeProviderAccountUsageSourceProfileId } from '@/daemon/connectedServices/accountUsage/nativeSourceIdentity';
import { buildConnectedServiceCredentialRecord, type ConnectedServiceCredentialRecordV1 } from '@happier-dev/protocol';

import { recordProviderAccountUsageSnapshotForSession } from '@/daemon/connectedServices/accountUsage/record';
import type { ProviderAccountUsagePersistenceScheduler } from '@/daemon/connectedServices/accountUsage/persistence';
import type { ProviderAccountUsageStore } from '@/daemon/connectedServices/accountUsage/store';
import { buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation } from '@/daemon/connectedServices/accountUsage/fromConnectedServiceQuotaObservation';
import { createDevinQuotaFetcher, readDevinLocalCredentials } from './quotaFetcher';

const POLL_INTERVAL_MS = 5 * 60_000;

export type DevinUsagePollSession = Readonly<{ sessionId: string; directory: string }>;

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
  const lastAttemptAt = new Map<string, number>();
  const inFlight = new Map<string, Promise<void>>();

  return async () => {
    const currentTime = now();
    await Promise.all(params.getSessions().map(async (session) => {
      const sessionId = session.sessionId.trim();
      if (!sessionId || currentTime - (lastAttemptAt.get(sessionId) ?? 0) < POLL_INTERVAL_MS) return;
      const active = inFlight.get(sessionId);
      if (active) return await active;
      lastAttemptAt.set(sessionId, currentTime);
      const work = (async () => {
        const snapshot = await fetchSnapshot({ now: currentTime, signal: AbortSignal.timeout(15_000) });
        if (!snapshot) return;
        await recordProviderAccountUsageSnapshotForSession({
          getChildren: params.getChildren,
          store: params.store,
          persistence: params.persistence,
          publishRecordId: params.publishRecordId,
          sourceProviderAccountId: snapshot.recordKey.accountSubjectId,
          sessionId,
          snapshot,
        });
      })().catch(() => {
        // Quota telemetry must never interfere with daemon or provider-session work.
      }).finally(() => {
        inFlight.delete(sessionId);
      });
      inFlight.set(sessionId, work);
      await work;
    }));
  };
}
