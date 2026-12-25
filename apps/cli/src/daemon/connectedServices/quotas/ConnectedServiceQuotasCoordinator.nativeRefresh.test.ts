import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sealProviderAccountUsageSnapshot, openSealedProviderAccountUsageSnapshot, type SealedProviderAccountUsageSnapshotV1, type ProviderAccountUsageSnapshotV1 } from '@happier-dev/protocol';

import { createOpenAiCodexQuotaFetcher } from '@/backends/codex/connectedServices/quotaFetcher';
import { createClaudeSubscriptionQuotaFetcher } from '@/backends/claude/connectedServices/quotaFetcher';
import { createDevinQuotaFetcher } from '@/backends/devin/connectedServices/quotaFetcher';
import { createProviderAccountUsageStore } from '../accountUsage/store';
import { createProviderAccountUsagePersistenceScheduler } from '../accountUsage/persistence';
import { buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation } from '../accountUsage/fromConnectedServiceQuotaObservation';
import { buildNativeProviderAccountUsageSourceProfileId } from '../accountUsage/nativeSourceIdentity';
import { ConnectedServiceQuotasCoordinator } from './ConnectedServiceQuotasCoordinator';

describe('native account usage refresh requests', () => {
  const directories: string[] = [];
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  it.each([
    ['plain', true], ['e2ee', true], ['plain', false], ['e2ee', false],
  ] as const)('queries the native Codex login and publishes its new figures (%s, cached=%s)', async (mode, cached) => {
    const home = await mkdtemp(join(tmpdir(), 'happier-native-usage-'));
    directories.push(home);
    await writeFile(join(home, 'auth.json'), JSON.stringify({ tokens: {
      id_token: 'fixture-id', access_token: 'fixture-access', refresh_token: 'fixture-refresh', account_id: 'acct-native',
    } }));
    let now = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const credentials = { token: 'test', encryption: { type: 'legacy' as const, secret: new Uint8Array(32).fill(9) } };
    const previous = buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation({ snapshot: {
      v: 1, serviceId: 'openai-codex', providerId: 'codex', activeAccountId: 'acct-native',
      profileId: buildNativeProviderAccountUsageSourceProfileId({ kind: 'providerSubject', providerId: 'codex', material: 'acct-native' }),
      fetchedAt: now - 10_000, staleAfterMs: 300_000, planLabel: null, accountLabel: null, source: 'runtime_event',
      meters: [{ meterId: 'session', label: 'Session', used: null, limit: null, unit: 'unknown', utilizationPct: 100, resetsAt: null, status: 'ok', details: {} }],
    } });
    const store = createProviderAccountUsageStore();
    if (cached) store.recordSnapshot(previous);
    let published: ProviderAccountUsageSnapshotV1 | undefined;
    let publishedMetadata: { status: string; fetchedAt: number; refreshErrorAt?: number } | undefined;
    let pendingAt = now;
    const network = vi.fn(async () => new Response(JSON.stringify({ rate_limit: {
      primary_window: { used_percent: 25, limit_window_seconds: 18_000, reset_at: Math.trunc(now / 1000) + 1000 },
    } }), { status: 200 }));
    vi.stubGlobal('fetch', network);
    const api = {
      getAccountEncryptionMode: async () => mode,
      listProviderAccountUsageRefreshRequests: async () => pendingAt ? [previous.recordId] : [],
      getConnectedServiceQuotaSnapshotSealed: async () => null,
      getConnectedServiceCredentialSealed: async () => null,
      getProviderAccountUsageSnapshotPlain: async () => ({ content: { t: 'plain' as const, v: previous }, metadata: { fetchedAt: previous.fetchedAtMs, refreshRequestedAt: pendingAt, staleAfterMs: 300_000, status: 'ok' as const } }),
      getProviderAccountUsageSnapshotSealed: async () => ({ sealed: sealProviderAccountUsageSnapshot({ snapshot: previous, material: { type: 'legacy', secret: credentials.encryption.secret }, randomBytes }), metadata: { fetchedAt: previous.fetchedAtMs, refreshRequestedAt: pendingAt, staleAfterMs: 300_000, status: 'ok' as const } }),
      registerProviderAccountUsageSnapshotPlain: async (input: { content: { v: ProviderAccountUsageSnapshotV1 }; metadata: { status: string; fetchedAt: number; refreshErrorAt?: number } }) => {
        published = input.content.v; publishedMetadata = input.metadata; pendingAt = 0;
      },
      registerProviderAccountUsageSnapshotSealed: async (input: { sealed: SealedProviderAccountUsageSnapshotV1; metadata: { status: string; fetchedAt: number; refreshErrorAt?: number } }) => {
        published = openSealedProviderAccountUsageSnapshot({ sealed: input.sealed, material: { type: 'legacy', secret: credentials.encryption.secret } }) ?? undefined;
        publishedMetadata = input.metadata; pendingAt = 0;
      },
    };
    const persistence = createProviderAccountUsagePersistenceScheduler({ api, credentials, randomBytes, now: () => now });
    const fetcher = createOpenAiCodexQuotaFetcher({ usageUrl: 'https://usage.test/codex', env: { CODEX_HOME: home } });
    const coordinator = new ConnectedServiceQuotasCoordinator({
      api, credentials, accountUsageStore: store, accountUsagePersistence: persistence,
      quotaFetchers: [fetcher],
      now: () => now, randomBytes,
    });
    try {
      await coordinator.tickOnce();
      await persistence.flush(1000);
      expect(published?.recordId).toBe(previous.recordId);
      expect(published?.meters[0]?.utilizationPct).toBe(25);
      expect(published?.fetchedAtMs).toBe(now);
      const queries = network.mock.calls.length;
      now += 1000;
      vi.setSystemTime(now);
      await coordinator.tickOnce();
      expect(network.mock.calls.length).toBe(queries);

      // A fresh read with unchanged percentages still acknowledges a new manual request.
      pendingAt = now;
      await coordinator.tickOnce();
      await persistence.flush(1000);
      expect(published?.fetchedAtMs).toBe(now);
      expect(pendingAt).toBe(0);
      const repeatedQueries = network.mock.calls.length;

      // A different currently signed-in account must not overwrite the requested account.
      await writeFile(join(home, 'auth.json'), JSON.stringify({ tokens: {
        id_token: 'other-id', access_token: 'other-access', refresh_token: 'other-refresh', account_id: 'other-account',
      } }));
      pendingAt = now;
      await coordinator.tickOnce();
      expect(network.mock.calls.length).toBe(repeatedQueries);
      expect(store.resolveRecordId(previous.recordId)?.meters[0]?.utilizationPct).toBe(25);

      // A failed provider query after proving the native login must settle this request
      // without inventing a newer observation or losing last-known meters.
      await writeFile(join(home, 'auth.json'), JSON.stringify({ tokens: {
        id_token: 'fixture-id', access_token: 'fixture-access', refresh_token: 'fixture-refresh', account_id: 'acct-native',
      } }));
      now += 1000;
      vi.setSystemTime(now);
      pendingAt = now;
      network.mockResolvedValueOnce(Response.json({ error: 'rate_limited' }, { status: 429 }));
      await coordinator.tickOnce();
      await persistence.flush(1000);
      expect(pendingAt).toBe(0);
      expect(published).toMatchObject({
        recordId: previous.recordId, fetchedAtMs: now - 1000, state: 'error_last_known_good',
        meters: [expect.objectContaining({ utilizationPct: 25 })],
      });
      expect(publishedMetadata).toMatchObject({ status: 'error', fetchedAt: now - 1000 });
      expect(published?.diagnostics?.[0]?.observedAtMs).toBeGreaterThanOrEqual(now);
      if (mode === 'e2ee') expect(publishedMetadata?.refreshErrorAt).toBeGreaterThanOrEqual(now);
    } finally {
      coordinator.dispose();
      persistence.dispose();
    }
  });

  it.each(['local', 'organization', 'disabled'] as const)('refreshes native Claude %s evidence with endpoint and identity policy', async (subject) => {
    const home = await mkdtemp(join(tmpdir(), 'happier-claude-usage-'));
    directories.push(home);
    let now = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const scope = 'user:inference user:profile user:sessions:claude_code user:mcp_servers user:file_upload';
    await writeFile(join(home, '.credentials.json'), JSON.stringify({ claudeAiOauth: {
      accessToken: 'claude-access', refreshToken: 'claude-refresh', expiresAt: now + 60_000, scopes: scope.split(' '),
    } }));
    const profileId = buildNativeProviderAccountUsageSourceProfileId({ kind: 'localCredential', providerId: 'claude', material: home });
    const previous = buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation({ snapshot: {
      v: 1, providerId: 'claude', serviceId: 'claude-subscription', profileId,
      ...(subject === 'organization' ? { activeAccountId: 'claude-user', providerOrganizationId: 'claude-org' } : {}),
      fetchedAt: now - 10_000, staleAfterMs: 300_000, planLabel: null, accountLabel: null, source: 'runtime_event',
      meters: [{ meterId: 'five_hour', label: '5 hour', used: null, limit: null, unit: 'unknown', utilizationPct: 100, resetsAt: null, status: 'ok', details: {} }],
    } });
    let organization = 'claude-org';
    const reads: string[] = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request) => {
      reads.push(String(url));
      return Response.json(String(url).endsWith('/profile')
        ? { account: { uuid: 'claude-user' }, organization: { uuid: organization } }
        : { five_hour: { utilization: 60 }, seven_day: { utilization: 40 } });
    });
    const store = createProviderAccountUsageStore();
    let published: ProviderAccountUsageSnapshotV1 | undefined;
    let pending = true;
    const credentials = { token: 'test', encryption: { type: 'legacy' as const, secret: new Uint8Array(32).fill(9) } };
    const api = {
      getAccountEncryptionMode: async () => 'plain' as const,
      getConnectedServiceQuotaSnapshotSealed: async () => null,
      getConnectedServiceCredentialSealed: async () => null,
      listProviderAccountUsageRefreshRequests: async () => pending ? [previous.recordId] : [],
      getProviderAccountUsageSnapshotPlain: async () => ({ content: { t: 'plain' as const, v: previous },
        metadata: { fetchedAt: previous.fetchedAtMs, refreshRequestedAt: now, staleAfterMs: 300_000, status: 'ok' as const } }),
      registerProviderAccountUsageSnapshotPlain: async (input: { content: { v: ProviderAccountUsageSnapshotV1 } }) => { published = input.content.v; pending = false; },
    };
    const persistence = createProviderAccountUsagePersistenceScheduler({ api, credentials, now: () => now });
    const coordinator = new ConnectedServiceQuotasCoordinator({ api, credentials, accountUsageStore: store, accountUsagePersistence: persistence,
      quotaFetchers: [createClaudeSubscriptionQuotaFetcher({ usageUrl: subject === 'disabled' ? undefined : 'https://usage.test/claude',
        disablePrivateEndpoint: subject === 'disabled', env: { CLAUDE_CONFIG_DIR: home } })],
      now: () => now, randomBytes });
    try {
      await coordinator.tickOnce();
      await persistence.flush(1000);
      if (subject === 'disabled') {
        expect(published).toBeUndefined();
        expect(reads).toEqual([]);
        return;
      }
      expect(published).toMatchObject({ recordId: previous.recordId, fetchedAtMs: now });
      expect(published?.meters).toEqual(expect.arrayContaining([
        expect.objectContaining({ meterId: 'five_hour', utilizationPct: 60 }),
        expect.objectContaining({ meterId: 'seven_day', utilizationPct: 40 }),
      ]));
      if (subject === 'organization') {
        organization = 'other-org';
        now += 1000;
        vi.setSystemTime(now);
        pending = true;
        const usageReads = reads.filter((url) => !url.endsWith('/profile')).length;
        await coordinator.tickOnce();
        expect(reads.filter((url) => !url.endsWith('/profile'))).toHaveLength(usageReads);
        expect(published?.fetchedAtMs).toBe(now - 1000);
      }
    } finally { coordinator.dispose(); persistence.dispose(); }
  });
});

describe('native account usage collection', () => {
  it.each(['plain', 'e2ee'] as const)('publishes the first Devin observation with consent (%s)', async (mode) => {
    const home = await mkdtemp(join(tmpdir(), 'happier-devin-usage-'));
    const data = join(home, 'devin');
    await mkdir(data);
    await writeFile(join(data, 'credentials.toml'), 'windsurf_api_key = "devin-session-token$fixture"');
    let allowed = false;
    let rejectPendingList = false;
    let rateLimitResponseDelayMs = 0;
    let subject = 'devin-user';
    let now = Date.now();
    const credentials = { token: 'test', encryption: { type: 'legacy' as const, secret: new Uint8Array(32).fill(9) } };
    const published: ProviderAccountUsageSnapshotV1[] = [];
    let pending: string[] = [];
    const network = vi.fn(async () => {
      if (rateLimitResponseDelayMs > 0) {
        now += rateLimitResponseDelayMs;
        rateLimitResponseDelayMs = 0;
        return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
      }
      return Response.json({
        userStatus: { userId: subject, planStatus: { dailyQuotaRemainingPercent: 80, dailyQuotaResetAtUnix: 1_795_939_200 } },
      });
    });
    vi.stubGlobal('fetch', network);
    const api = {
      getAccountEncryptionMode: async () => mode,
      listProviderAccountUsageRefreshRequests: async () => {
        if (rejectPendingList) throw new Error('Temporary service outage');
        return pending;
      },
      getConnectedServiceCredentialSealed: async () => null,
      getConnectedServiceQuotaSnapshotSealed: async () => null,
      registerProviderAccountUsageSnapshotPlain: async (input: { content: { v: ProviderAccountUsageSnapshotV1 } }) => {
        published.push(input.content.v);
      },
      registerProviderAccountUsageSnapshotSealed: async (input: { sealed: SealedProviderAccountUsageSnapshotV1 }) => {
        const snapshot = openSealedProviderAccountUsageSnapshot({ sealed: input.sealed, material: credentials.encryption });
        if (snapshot) published.push(snapshot);
      },
    };
    const store = createProviderAccountUsageStore();
    const persistence = createProviderAccountUsagePersistenceScheduler({ api, credentials, randomBytes, now: () => now });
    const coordinator = new ConnectedServiceQuotasCoordinator({
      api, credentials, randomBytes, accountUsageStore: store, accountUsagePersistence: persistence,
      quotaFetchers: [createDevinQuotaFetcher({ env: { HAPPIER_DEVIN_CREDENTIALS_PATH: join(data, 'credentials.toml') }, staleAfterMs: 300_000 })],
      readAccountUsageReadSettings: () => allowed ? { byServiceId: { devin: true } } : null,
      now: () => now,
      failureBackoffMinMs: 1_000, failureBackoffJitterPct: 0,
    });
    try {
      await coordinator.tickOnce();
      expect(network).not.toHaveBeenCalled();
      expect(published).toHaveLength(0);

      allowed = true;
      await coordinator.tickOnce();
      await persistence.flush(1000);
      expect(published[0]).toMatchObject({
        providerId: 'devin', recordKey: { accountSubjectId: 'devin-user' },
        meters: [expect.objectContaining({ meterId: 'daily', utilizationPct: 20, resetsAt: 1_795_939_200_000 })],
      });
      const first = published[0]!;
      await coordinator.tickOnce();
      expect(network).toHaveBeenCalledTimes(1);

      pending = [first.recordId];
      now += 1_000;
      coordinator.requestNativeUsageRefresh();
      await coordinator.tickOnce();
      await persistence.flush(1000);
      expect(published[1]).toMatchObject({ recordId: first.recordId, fetchedAtMs: now });

      rejectPendingList = true;
      coordinator.requestNativeUsageRefresh();
      now += 1_000;
      await coordinator.tickOnce();
      await persistence.flush(1000);
      expect(published).toHaveLength(2);
      rejectPendingList = false;
      now += 1_000;
      await coordinator.tickOnce();
      await persistence.flush(1000);
      expect(published[2]).toMatchObject({ recordId: first.recordId, fetchedAtMs: now });

      rateLimitResponseDelayMs = 10_000;
      now += 1_000;
      coordinator.requestNativeUsageRefresh();
      await coordinator.tickOnce();
      const callsAfterRateLimit = network.mock.calls.length;
      const backoffEndsAt = now + 60_000;
      now = backoffEndsAt - 1;
      coordinator.requestNativeUsageRefresh();
      await coordinator.tickOnce();
      expect(network).toHaveBeenCalledTimes(callsAfterRateLimit);
      now = backoffEndsAt;
      await coordinator.tickOnce();
      await persistence.flush(1000);
      expect(network).toHaveBeenCalledTimes(callsAfterRateLimit + 1);
      expect(published[3]).toMatchObject({ recordId: first.recordId, fetchedAtMs: now });

      await rm(join(data, 'credentials.toml'));
      now += 1_000;
      coordinator.requestNativeUsageRefresh();
      await coordinator.tickOnce();
      expect(network).toHaveBeenCalledTimes(callsAfterRateLimit + 1);
      await writeFile(join(data, 'credentials.toml'), 'windsurf_api_key = "devin-session-token$fixture"');
      now += 1_000;
      coordinator.requestNativeUsageRefresh();
      await coordinator.tickOnce();
      await persistence.flush(1000);
      expect(published[4]).toMatchObject({ recordId: first.recordId, fetchedAtMs: now });

      const lastSameSubject = now;
      subject = 'other-devin-user';
      now += 1_000;
      coordinator.requestNativeUsageRefresh();
      await coordinator.tickOnce();
      await persistence.flush(1000);
      expect(published[5]?.recordId).not.toBe(first.recordId);
      expect(published[5]?.recordKey.accountSubjectId).toBe(subject);
      expect(published.filter(({ recordId }) => recordId === first.recordId).map(({ fetchedAtMs }) => fetchedAtMs))
        .toEqual([first.fetchedAtMs, first.fetchedAtMs + 1_000, first.fetchedAtMs + 3_000, backoffEndsAt, lastSameSubject]);
    } finally {
      coordinator.dispose();
      persistence.dispose();
      vi.unstubAllGlobals();
      await rm(home, { recursive: true, force: true });
    }
  });

  it('links the saved Devin record to Sessions that use the same native login', async () => {
    const home = await mkdtemp(join(tmpdir(), 'happier-devin-usage-link-'));
    const credentialsPath = join(home, 'credentials.toml');
    await writeFile(credentialsPath, 'windsurf_api_key = "devin-session-token$fixture"');
    vi.stubGlobal('fetch', async () => Response.json({
      userStatus: { userId: 'devin-user', planStatus: { dailyQuotaRemainingPercent: 80 } },
    }));
    let now = Date.now();
    let allowed = true;
    let rejectSave = true;
    let rejectLink = false;
    const saved: string[] = [];
    const links: Array<Readonly<{ sessionId: string; recordId: string }>> = [];
    const sessions: Array<{ sessionId: string; agentId: string; environmentVariables?: Record<string, string> }> = [
      { sessionId: 'same-login', agentId: 'devin' },
      { sessionId: 'other-agent', agentId: 'claude' },
      { sessionId: 'own-key', agentId: 'devin', environmentVariables: { WINDSURF_API_KEY: 'other' } },
      { sessionId: 'other-login', agentId: 'devin', environmentVariables: { HAPPIER_DEVIN_CREDENTIALS_PATH: join(home, 'other.toml') } },
    ];
    const credentials = { token: 'test', encryption: { type: 'legacy' as const, secret: new Uint8Array(32).fill(9) } };
    const api = {
      getAccountEncryptionMode: async () => 'plain' as const,
      getConnectedServiceCredentialSealed: async () => null,
      getConnectedServiceQuotaSnapshotSealed: async () => null,
      registerProviderAccountUsageSnapshotPlain: async (input: { recordId: string }) => {
        if (rejectSave) throw new Error('Temporary service outage');
        saved.push(input.recordId);
      },
    };
    const persistence = createProviderAccountUsagePersistenceScheduler({ api, credentials, randomBytes, now: () => now });
    const coordinator = new ConnectedServiceQuotasCoordinator({
      api, credentials, randomBytes, accountUsageStore: createProviderAccountUsageStore(), accountUsagePersistence: persistence,
      quotaFetchers: [createDevinQuotaFetcher({ env: { HAPPIER_DEVIN_CREDENTIALS_PATH: credentialsPath }, staleAfterMs: 300_000 })],
      readAccountUsageReadSettings: () => allowed ? { byServiceId: { devin: true } } : null,
      listNativeUsageSessions: () => sessions,
      publishAccountUsageRecordId: async (link) => {
        if (rejectLink) throw new Error('Temporary service outage');
        links.push(link);
      },
      now: () => now,
    });
    const tick = async () => {
      await coordinator.tickOnce();
      await persistence.flush(1000);
      await new Promise((resolve) => setImmediate(resolve));
    };
    try {
      await coordinator.tickOnce();
      await persistence.flush(100);
      expect(links).toEqual([]);

      rejectSave = false;
      now += 600_000;
      await tick();
      expect(saved).not.toHaveLength(0);
      expect(links).toEqual([{ sessionId: 'same-login', recordId: saved[0] }]);

      rejectLink = true;
      sessions.push({ sessionId: 'started-later', agentId: 'devin' });
      now += 60_000;
      await tick();
      rejectLink = false;
      now += 60_000;
      await tick();
      now += 60_000;
      await tick();
      expect(links).toEqual([
        { sessionId: 'same-login', recordId: saved[0] },
        { sessionId: 'started-later', recordId: saved[0] },
      ]);

      allowed = false;
      sessions.push({ sessionId: 'after-consent-withdrawn', agentId: 'devin' });
      now += 60_000;
      await tick();
      expect(links).toHaveLength(2);
    } finally {
      coordinator.dispose();
      persistence.dispose();
      vi.unstubAllGlobals();
      await rm(home, { recursive: true, force: true });
    }
  });
});
