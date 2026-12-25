import {
  buildConnectedServiceCredentialRecord,
  ConnectedServiceQuotaSnapshotV1Schema,
  type ConnectedServiceCredentialRecordV1,
  type ConnectedServiceQuotaSnapshotV1,
  type ProviderAccountUsageSnapshotV1,
} from '@happier-dev/protocol';
import {
  buildNativeProviderAccountUsageSourceProfileId,
  isNativeLocalCredentialUsageSourceProfileId,
} from '@/daemon/connectedServices/accountUsage/nativeSourceIdentity';
import { buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation } from '@/daemon/connectedServices/accountUsage/fromConnectedServiceQuotaObservation';
import {
  ConnectedServiceQuotaFetchError,
  type ConnectedServiceQuotaFetcherDescriptor,
} from '@/daemon/connectedServices/quotas/types';
import {
  isLoopbackManagedOpenCodeBaseUrl,
  readSharedManagedOpenCodeServerStateBestEffort,
  type SharedManagedOpenCodeServerState,
} from '../server/sharedManagedServer';
import { resolveOpenCodeManagedServerStateCredential } from '../server/openCodeManagedServerCredential';
import { buildOpenCodeServerBasicAuthHeader } from '../server/openCodeServerAuth';
import { readOpenCodePersonalApiCredential, type OpenCodePersonalApiCredential } from '../shared/openCodeAuthState';

const OPEN_CODE_CONSOLE_SERVICE_ID = 'opencode-console' as const;
const OPEN_CODE_PROVIDER_ID = 'opencode';
const DEFAULT_STALE_AFTER_MS = 5 * 60_000;
const OPEN_CODE_GO_USAGE_ENDPOINT = 'https://opencode.ai/inference/go/v1/usage';

type UsageWindow = Readonly<{ percent?: unknown; limited?: unknown; resetsAt?: unknown }>;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function usageData(raw: unknown): Record<string, unknown> | null {
  const root = asRecord(raw);
  if (!root) return null;
  return asRecord(root.data) ?? root;
}

function finiteTimestamp(value: unknown): number | null {
  const numeric = finiteNumber(value);
  if (numeric !== null) return numeric;
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function quotaMeter(meterId: string, label: string, window: UsageWindow | undefined) {
  if (!window) return null;
  const usedPct = finiteNumber(window.percent);
  if (usedPct === null || usedPct < 0 || usedPct > 100) return null;
  const resetsAt = finiteTimestamp(window.resetsAt);
  return {
    meterId,
    label,
    used: usedPct,
    limit: 100,
    remaining: 100 - usedPct,
    remainingPct: 100 - usedPct,
    usedPct,
    unit: 'unknown' as const,
    utilizationPct: usedPct,
    resetsAt: resetsAt !== null && resetsAt >= 0 ? Math.trunc(resetsAt) : null,
    status: 'ok' as const,
    isExhausted: window.limited === true || usedPct >= 100,
  };
}

function mapPersonalGoUsageToQuotaSnapshot(input: Readonly<{
  raw: unknown;
  now: number;
  nativeCredentialProfileId: string;
  staleAfterMs?: number;
}>): ConnectedServiceQuotaSnapshotV1 | null {
  const profileId = input.nativeCredentialProfileId.trim();
  if (!profileId) return null;
  const usage = asRecord(asRecord(input.raw)?.usage);
  if (!usage) return null;
  const meters = [
    quotaMeter('session', '5-hour', asRecord(usage.rolling) as UsageWindow | undefined),
    quotaMeter('weekly', 'Weekly', asRecord(usage.weekly) as UsageWindow | undefined),
    quotaMeter('monthly', 'Monthly', asRecord(usage.monthly) as UsageWindow | undefined),
  ].filter((meter): meter is NonNullable<typeof meter> => meter !== null);
  if (meters.length === 0) return null;
  return ConnectedServiceQuotaSnapshotV1Schema.parse({
    v: 1,
    serviceId: OPEN_CODE_CONSOLE_SERVICE_ID,
    profileId,
    fetchedAt: input.now,
    staleAfterMs: input.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
    planLabel: 'OpenCode Go',
    accountLabel: 'OpenCode Go',
    providerId: OPEN_CODE_PROVIDER_ID,
    // A personal Go key carries no provider account id; the local-credential profile names it.
    fetchedAtMs: input.now,
    staleAtMs: input.now + (input.staleAfterMs ?? DEFAULT_STALE_AFTER_MS),
    source: 'provider_api',
    confidence: 'exact',
    meters,
  });
}

export function mapOpenCodeUsageLimitsToQuotaSnapshot(input: Readonly<{
  raw: unknown;
  now: number;
  expectedWorkspaceId?: string | null;
  staleAfterMs?: number;
  nativeCredentialProfileId?: string;
}>): ConnectedServiceQuotaSnapshotV1 | null {
  if (typeof input.nativeCredentialProfileId === 'string') {
    const personal = mapPersonalGoUsageToQuotaSnapshot({
      raw: input.raw,
      now: input.now,
      nativeCredentialProfileId: input.nativeCredentialProfileId,
      staleAfterMs: input.staleAfterMs,
    });
    if (personal) return personal;
  }
  const data = usageData(input.raw);
  const workspace = asRecord(data?.workspace);
  const workspaceId = typeof workspace?.id === 'string' ? workspace.id.trim() : '';
  if (!workspaceId || (input.expectedWorkspaceId && workspaceId !== input.expectedWorkspaceId)) return null;

  const go = asRecord(data?.go);
  const meters = [
    quotaMeter('session', '5-hour', asRecord(go?.rolling) as UsageWindow | undefined),
    quotaMeter('weekly', 'Weekly', asRecord(go?.weekly) as UsageWindow | undefined),
    quotaMeter('monthly', 'Monthly', asRecord(go?.monthly) as UsageWindow | undefined),
  ].filter((meter): meter is NonNullable<typeof meter> => meter !== null);
  if (meters.length === 0) return null;

  const profileId = buildNativeProviderAccountUsageSourceProfileId({
    kind: 'providerSubject', providerId: OPEN_CODE_PROVIDER_ID, material: workspaceId,
  });
  return ConnectedServiceQuotaSnapshotV1Schema.parse({
    v: 1,
    serviceId: OPEN_CODE_CONSOLE_SERVICE_ID,
    profileId,
    fetchedAt: input.now,
    staleAfterMs: input.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
    planLabel: go ? 'OpenCode Go' : 'OpenCode Console',
    accountLabel: typeof workspace?.name === 'string' ? workspace.name : 'OpenCode Console',
    providerId: OPEN_CODE_PROVIDER_ID,
    activeAccountId: workspaceId,
    fetchedAtMs: input.now,
    staleAtMs: input.now + (input.staleAfterMs ?? DEFAULT_STALE_AFTER_MS),
    source: 'provider_api',
    confidence: 'exact',
    meters,
  });
}

async function fetchOpenCodeUsageLimits(input: Readonly<{
  state: SharedManagedOpenCodeServerState;
  directory: string;
  now: number;
  signal: AbortSignal;
  expectedWorkspaceId?: string | null;
}>): Promise<ConnectedServiceQuotaSnapshotV1 | null> {
  const baseUrl = input.state.baseUrl.trim().replace(/\/+$/, '');
  if (!isLoopbackManagedOpenCodeBaseUrl(baseUrl)) return null;
  let endpoint: URL;
  try {
    endpoint = new URL('/api/experimental/usage/limits', `${baseUrl}/`);
  } catch {
    return null;
  }
  endpoint.searchParams.set('directory', input.directory);
  const stateCredential = resolveOpenCodeManagedServerStateCredential({ state: input.state, baseUrl });
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(stateCredential ? { Authorization: buildOpenCodeServerBasicAuthHeader(stateCredential) } : {}),
      },
      signal: input.signal,
    });
  } catch (error) {
    throw new ConnectedServiceQuotaFetchError('OpenCode usage request failed', { quotaFetchErrorCode: 'network' });
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new ConnectedServiceQuotaFetchError(`OpenCode usage request failed (${response.status})`, {
      status: response.status,
      quotaFetchErrorCode: response.status === 401 ? 'auth_failure' : 'provider_backoff',
    });
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new ConnectedServiceQuotaFetchError('OpenCode usage response was malformed', { quotaFetchErrorCode: 'malformed' });
  }
  return mapOpenCodeUsageLimitsToQuotaSnapshot({
    raw,
    now: input.now,
    expectedWorkspaceId: input.expectedWorkspaceId,
  });
}

async function fetchPersonalGoUsageQuota(input: Readonly<{
  credential: OpenCodePersonalApiCredential;
  now: number;
  signal: AbortSignal;
}>): Promise<ConnectedServiceQuotaSnapshotV1 | null> {
  let response: Response;
  try {
    response = await fetch(OPEN_CODE_GO_USAGE_ENDPOINT, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${input.credential.token}`,
      },
      signal: input.signal,
    });
  } catch {
    throw new ConnectedServiceQuotaFetchError('OpenCode Go usage request failed', { quotaFetchErrorCode: 'network' });
  }
  // Go uses 403 for a key without a subscription, which is absence of Go usage, not a daemon failure.
  if (response.status === 403) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new ConnectedServiceQuotaFetchError(`OpenCode Go usage request failed (${response.status})`, {
      status: response.status,
      quotaFetchErrorCode: response.status === 401 ? 'auth_failure' : 'provider_backoff',
      reconnectRequired: response.status === 401,
    });
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new ConnectedServiceQuotaFetchError('OpenCode Go usage response was malformed', { quotaFetchErrorCode: 'malformed' });
  }
  return mapOpenCodeUsageLimitsToQuotaSnapshot({
    raw,
    now: input.now,
    nativeCredentialProfileId: input.credential.profileId,
  });
}

function nativePersonalGoUsageCredential(
  snapshot: ProviderAccountUsageSnapshotV1,
  env: NodeJS.ProcessEnv,
  now: number,
): ConnectedServiceCredentialRecordV1 | null {
  if (snapshot.providerId !== OPEN_CODE_PROVIDER_ID || snapshot.accountSubject.kind !== 'provisionalLocalSubject') return null;
  const mergeKey = snapshot.accountSubject.mergeKey ?? '';
  const prefix = `${OPEN_CODE_CONSOLE_SERVICE_ID}:`;
  if (!mergeKey.startsWith(prefix)) return null;
  const profileId = mergeKey.slice(prefix.length);
  if (!isNativeLocalCredentialUsageSourceProfileId(profileId)) return null;
  const credential = readOpenCodePersonalApiCredential(env);
  if (!credential || credential.profileId !== profileId) return null;
  return buildConnectedServiceCredentialRecord({
    now,
    serviceId: OPEN_CODE_CONSOLE_SERVICE_ID,
    profileId,
    kind: 'token',
    token: { token: credential.token, providerAccountId: null, providerEmail: null },
  });
}

function nativeUsageCredential(snapshot: ProviderAccountUsageSnapshotV1, now: number): ConnectedServiceCredentialRecordV1 | null {
  if (snapshot.providerId !== OPEN_CODE_PROVIDER_ID || snapshot.recordKey.subjectKind !== 'account') return null;
  const workspaceId = snapshot.recordKey.accountSubjectId;
  return buildConnectedServiceCredentialRecord({
    now,
    serviceId: OPEN_CODE_CONSOLE_SERVICE_ID,
    profileId: buildNativeProviderAccountUsageSourceProfileId({
      kind: 'providerSubject', providerId: OPEN_CODE_PROVIDER_ID, material: workspaceId,
    }),
    kind: 'token',
    token: { token: 'local-managed-opencode-server', providerAccountId: workspaceId, providerEmail: null },
  });
}

export const openCodeConsoleQuotaFetcherDescriptor: ConnectedServiceQuotaFetcherDescriptor = {
  loadQuota: ({ env }) => ({
    serviceId: OPEN_CODE_CONSOLE_SERVICE_ID,
    nativeUsageProviderId: OPEN_CODE_PROVIDER_ID,
    pollPolicy: { minPollIntervalMs: 5 * 60_000 },
    readRequestedNativeCredentialForUsage: async ({ snapshot, now }) => {
      const record = nativeUsageCredential(snapshot, now) ?? nativePersonalGoUsageCredential(snapshot, env, now);
      return record ? { providerId: OPEN_CODE_PROVIDER_ID, record } : null;
    },
    fetch: async ({ record, now, signal }) => {
      if (record.serviceId !== OPEN_CODE_CONSOLE_SERVICE_ID || record.kind !== 'token') return null;
      if (isNativeLocalCredentialUsageSourceProfileId(record.profileId)) {
        return await fetchPersonalGoUsageQuota({
          credential: { token: record.token.token, profileId: record.profileId },
          now,
          signal,
        });
      }
      const state = await readSharedManagedOpenCodeServerStateBestEffort();
      if (!state || state.status === 'failed' || state.status === 'starting') return null;
      return await fetchOpenCodeUsageLimits({
        state,
        directory: state.activeServerDir ?? process.cwd(),
        now,
        signal,
        expectedWorkspaceId: record.token.providerAccountId,
      });
    },
  }),
};

export async function fetchCurrentOpenCodeUsageSnapshot(input: Readonly<{
  directory: string;
  now: number;
  signal: AbortSignal;
  /** Null for a connected OpenCode session: its Claude/Codex login is not its native Go account. */
  env?: NodeJS.ProcessEnv | null;
}>): Promise<ProviderAccountUsageSnapshotV1 | null> {
  const state = await readSharedManagedOpenCodeServerStateBestEffort();
  if (state && state.status !== 'failed' && state.status !== 'starting') {
    const quota = await fetchOpenCodeUsageLimits({ ...input, state });
    if (quota?.activeAccountId) {
      const workspaceId = quota.activeAccountId;
      return buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation({
        snapshot: { ...quota, providerId: OPEN_CODE_PROVIDER_ID, activeAccountId: workspaceId },
        sourceProviderAccountId: workspaceId,
      });
    }
  }
  if (input.env === null) return null;
  const credential = readOpenCodePersonalApiCredential(input.env ?? process.env);
  if (!credential) return null;
  const quota = await fetchPersonalGoUsageQuota({ credential, now: input.now, signal: input.signal });
  return quota
    ? buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation({ snapshot: quota, observedAtMs: input.now })
    : null;
}
