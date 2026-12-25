import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation } from '@/daemon/connectedServices/accountUsage/fromConnectedServiceQuotaObservation';
import { buildNativeProviderAccountUsageSourceProfileId } from '@/daemon/connectedServices/accountUsage/nativeSourceIdentity';
import { fetchCurrentOpenCodeUsageSnapshot, mapOpenCodeUsageLimitsToQuotaSnapshot, openCodeConsoleQuotaFetcherDescriptor } from './usageLimits';

async function writeNativeGoCredential() {
  const xdgDataHome = await mkdtemp(join(tmpdir(), 'happier-opencode-go-usage-'));
  await mkdir(join(xdgDataHome, 'opencode'), { recursive: true });
  await writeFile(join(xdgDataHome, 'opencode', 'auth.json'), JSON.stringify({
    opencode: { type: 'api', key: 'personal-go-key' },
  }));
  return xdgDataHome;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('mapOpenCodeUsageLimitsToQuotaSnapshot', () => {
  it('maps OpenCode Go windows into native provider quota meters', () => {
    const snapshot = mapOpenCodeUsageLimitsToQuotaSnapshot({
      raw: {
        data: {
          workspace: { id: 'wrk_test', name: 'Personal' },
          go: {
            rolling: { percent: 30, limited: false, resetsAt: 2_000 },
            weekly: { percent: 58, limited: false, resetsAt: 3_000 },
            monthly: { percent: 100, limited: true, resetsAt: 4_000 },
          },
          budgets: [],
        },
      },
      now: 1_000,
    });

    expect(snapshot?.serviceId).toBe('opencode-console');
    expect(snapshot?.providerId).toBe('opencode');
    expect(snapshot?.activeAccountId).toBe('wrk_test');
    expect(snapshot?.meters.map((meter) => [meter.meterId, meter.utilizationPct, meter.remainingPct])).toEqual([
      ['session', 30, 70],
      ['weekly', 58, 42],
      ['monthly', 100, 0],
    ]);
    expect(snapshot?.meters[2]?.isExhausted).toBe(true);
  });

  it('keeps an exhausted window with zero remaining and rejects a different account', () => {
    const raw = {
      workspace: { id: 'wrk_test', name: 'Personal' },
      go: { rolling: { percent: 100, limited: true, resetsAt: 2_000 } },
    };

    expect(mapOpenCodeUsageLimitsToQuotaSnapshot({ raw, now: 1_000 })?.meters[0]?.remainingPct).toBe(0);
    expect(mapOpenCodeUsageLimitsToQuotaSnapshot({
      raw,
      now: 1_000,
      expectedWorkspaceId: 'wrk_other',
    })).toBeNull();
  });

  it('returns no quota when the account has no supported usage windows', () => {
    expect(mapOpenCodeUsageLimitsToQuotaSnapshot({
      raw: { workspace: { id: 'wrk_test', name: 'Personal' }, budgets: [] },
      now: 1_000,
    })).toBeNull();
  });

  it('refreshes only the same OpenCode Console account through the native usage path', async () => {
    const quota = mapOpenCodeUsageLimitsToQuotaSnapshot({
      raw: {
        workspace: { id: 'wrk_test', name: 'Personal' },
        go: { rolling: { percent: 30, limited: false, resetsAt: 2_000 } },
      },
      now: 1_000,
    });
    expect(quota).not.toBeNull();
    const snapshot = buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation({
      snapshot: quota!,
      sourceProviderAccountId: 'wrk_test',
    });
    const fetcher = openCodeConsoleQuotaFetcherDescriptor.loadQuota?.({ env: {}, staleAfterMs: 300_000 });
    const native = await fetcher?.readRequestedNativeCredentialForUsage?.({
      snapshot,
      now: 1_000,
      signal: AbortSignal.timeout(1_000),
    });

    expect(native?.providerId).toBe('opencode');
    expect(native?.record.serviceId).toBe('opencode-console');
    expect(native?.record.kind === 'token' ? native.record.token.providerAccountId : null).toBe('wrk_test');
  });

  it('maps a personal Go API-key response without requiring a Console organization id', () => {
    const snapshot = mapOpenCodeUsageLimitsToQuotaSnapshot({
      raw: {
        usage: {
          rolling: { status: 'ok', percent: 54, resetsAt: '2026-12-01T18:34:18.000Z' },
          weekly: { status: 'rate-limited', percent: 100, resetsAt: '2026-12-07T00:00:00.000Z' },
          monthly: { status: 'ok', percent: 89, resetsAt: '2026-12-14T20:06:31.000Z' },
        },
      },
      now: 1_000,
      nativeCredentialProfileId: 'native:personal-go-key',
    });

    expect(snapshot).toMatchObject({
      serviceId: 'opencode-console',
      profileId: 'native:personal-go-key',
      providerId: 'opencode',
      planLabel: 'OpenCode Go',
    });
    // A personal key names no provider account; the local-credential profile identifies it.
    expect(snapshot?.activeAccountId).toBeUndefined();
    expect(snapshot?.meters.map((meter) => [meter.meterId, meter.remainingPct, meter.isExhausted, meter.resetsAt])).toEqual([
      ['session', 46, false, Date.parse('2026-12-01T18:34:18.000Z')],
      ['weekly', 0, true, Date.parse('2026-12-07T00:00:00.000Z')],
      ['monthly', 11, false, Date.parse('2026-12-14T20:06:31.000Z')],
    ]);
  });

  it('uses the personal Go key only for a native session when managed Console data is absent', async () => {
    const xdgDataHome = await writeNativeGoCredential();
    const fetchMock = vi.fn(async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) => new Response(JSON.stringify({
      usage: {
        rolling: { status: 'ok', percent: 54, resetsAt: '2026-12-01T18:34:18.000Z' },
        weekly: { status: 'ok', percent: 21, resetsAt: '2026-12-07T00:00:00.000Z' },
        monthly: { status: 'ok', percent: 89, resetsAt: '2026-12-14T20:06:31.000Z' },
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('HAPPIER_OPENCODE_SERVER_STATE_PATH', join(xdgDataHome, 'missing-managed-state.json'));
    vi.stubEnv('XDG_DATA_HOME', xdgDataHome);
    try {
      const request = {
        directory: '/workspace',
        now: 1_000,
        signal: AbortSignal.timeout(1_000),
      };
      await expect(fetchCurrentOpenCodeUsageSnapshot({ ...request, env: null })).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();

      const snapshot = await fetchCurrentOpenCodeUsageSnapshot(request);
      expect(snapshot?.providerId).toBe('opencode');
      expect(snapshot?.meters.map((meter) => [meter.meterId, meter.remainingPct])).toEqual([
        ['session', 46],
        ['weekly', 79],
        ['monthly', 11],
      ]);
      expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://opencode.ai/inference/go/v1/usage');
    } finally {
      await rm(xdgDataHome, { recursive: true, force: true });
    }
  });

  it('refreshes the same native Go account without importing it as a connected profile', async () => {
    const xdgDataHome = await writeNativeGoCredential();
    const nativeCredentialProfileId = buildNativeProviderAccountUsageSourceProfileId({
      kind: 'localCredential',
      providerId: 'opencode',
      material: 'personal-go-key',
    });
    const snapshot = buildProviderAccountUsageSnapshotFromConnectedServiceQuotaObservation({
      snapshot: mapOpenCodeUsageLimitsToQuotaSnapshot({
        raw: {
          usage: {
            rolling: { status: 'ok', percent: 54, resetsAt: '2026-12-01T18:34:18.000Z' },
          },
        },
        now: 1_000,
        nativeCredentialProfileId,
      })!,
    });
    const fetcher = openCodeConsoleQuotaFetcherDescriptor.loadQuota?.({
      env: { XDG_DATA_HOME: xdgDataHome },
      staleAfterMs: 300_000,
    });
    try {
      const native = await fetcher?.readRequestedNativeCredentialForUsage?.({
        snapshot,
        now: 1_000,
        signal: AbortSignal.timeout(1_000),
      });
      expect(native?.providerId).toBe('opencode');
      expect(native?.record.serviceId).toBe('opencode-console');
      expect(native?.record.kind === 'token' ? native.record.token.providerAccountId : null).toBeNull();

      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
        usage: {
          rolling: { status: 'ok', percent: 20, resetsAt: '2026-12-01T18:34:18.000Z' },
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } })));
      const refreshed = native ? await fetcher?.fetch({
        record: native.record,
        now: 2_000,
        signal: AbortSignal.timeout(1_000),
      }) : null;
      expect(refreshed?.profileId).toBe(native?.record.profileId);
      expect(refreshed?.meters[0]?.remainingPct).toBe(80);
    } finally {
      await rm(xdgDataHome, { recursive: true, force: true });
    }
  });
});
