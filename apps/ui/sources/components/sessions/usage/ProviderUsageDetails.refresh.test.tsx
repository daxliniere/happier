import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@/dev/testkit';
import { resolveAuthCredentialsScopeKey } from '@/auth/storage/resolveAuthCredentialsScopeKey';
import { computeConnectedServiceQuotaGaugeViewModel } from '@/sync/domains/connectedServices/connectedServiceQuotaGauge';
import { refreshProviderAccountUsage } from '@/sync/domains/connectedServices/accountUsage/refreshProviderAccountUsage';
import { refreshQuotaSnapshot, buildQuotaSnapshotScopeKey } from '@/sync/domains/connectedServices/connectedServiceQuotaSnapshotStore';
import { connectedServiceQuotaGaugeFormatter } from './connectedServiceQuotaGaugeFormatter';
import { ProviderUsageDetails } from './ProviderUsageDetails';
import { ActivitySpinner } from '@/components/ui/feedback/ActivitySpinner';
import { StyleSheet } from 'react-native';
import { lightTheme } from '@/theme';
import { getStorage } from '@/sync/domains/state/storageStore';

const auth = vi.hoisted(() => ({ credentials: { token: 'test', secret: 'test' } }));
vi.mock('@/auth/context/AuthContext', () => ({ useAuth: () => auth }));
const api = vi.hoisted(() => ({ request: vi.fn(), get: vi.fn(), requestQuota: vi.fn() }));
vi.mock('@/sync/api/account/apiProviderAccountUsageV3', () => ({
    requestProviderAccountUsageRefreshPlain: api.request,
    getProviderAccountUsageSnapshotPlain: api.get,
}));
vi.mock('@/sync/api/account/apiConnectedServicesQuotasV3', () => ({ requestConnectedServiceQuotaSnapshotRefreshV3: api.requestQuota }));

const recordId = 'paug_v1_abcdefgh';
const credentialScope = resolveAuthCredentialsScopeKey(auth.credentials);
function gauge(profileId: string, used = 30) {
    const result = computeConnectedServiceQuotaGaugeViewModel({
        snapshot: { v: 1, serviceId: 'openai-codex', profileId, fetchedAt: 1_000, staleAfterMs: 60_000,
            planLabel: null, accountLabel: null,
            meters: [
                { meterId: 'weekly', label: 'Weekly', used, limit: 100, unit: 'count',
                    utilizationPct: null, resetsAt: null, status: 'ok', details: {} },
                { meterId: 'extra_usage', label: 'Spend', used: 0, limit: 100, unit: 'credits',
                    utilizationPct: null, resetsAt: null, status: 'ok', details: {} },
                { meterId: 'spend', providerLimitId: 'spend_cap', label: 'Spend', used: null, limit: null, unit: 'unknown',
                    utilizationPct: 0, resetsAt: null, status: 'ok', details: {} },
            ] },
        windowMode: 'most_constrained', nowMs: 1_000, formatter: connectedServiceQuotaGaugeFormatter,
    });
    if (!result) throw new Error('Expected usage');
    return result;
}

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => vi.useRealTimers());

describe('usage refresh indicator', () => {
    it('shows an exhausted limit as an empty bar, with its name and figures in red', async () => {
        const textColours = (used: number) => async () => {
            const screen = await renderScreen(<ProviderUsageDetails viewModel={gauge('work', used)} />);
            const row = screen.findByTestId('agent-input-provider-usage-meter:weekly');
            if (!row) throw new Error('Expected the weekly quota row');
            const fill = screen.findByTestId('agent-input-provider-usage-meter-bar:weekly:fill');
            const colours = row.findAll((node) => String(node.type) === 'Text' && typeof node.props.children === 'string')
                .map((node) => StyleSheet.flatten(node.props.style)?.color);
            const width = StyleSheet.flatten(fill?.props.style)?.width;
            await screen.unmount();
            return { colours, width };
        };
        const exhausted = await textColours(100)();
        expect(exhausted.width).toBe('0%');
        expect(exhausted.colours.length).toBeGreaterThanOrEqual(2);
        expect(exhausted.colours.every((colour) => colour === lightTheme.colors.state.danger.foreground)).toBe(true);
        const reset = await textColours(0)();
        expect(reset.width).toBe('100%');
        expect(reset.colours.some((colour) => colour === lightTheme.colors.state.danger.foreground)).toBe(false);
    });

    it('says when the latest check failed and which reading is shown', async () => {
        const current = await renderScreen(<ProviderUsageDetails viewModel={gauge('work')} />);
        expect(current.findByTestId('agent-input-provider-usage-out-of-date')).toBeNull();
        await current.unmount();
        const screen = await renderScreen(<ProviderUsageDetails
            viewModel={{ ...gauge('work'), outOfDate: { readingAtMs: 1_000, failedAtMs: 5_000 } }} />);
        expect(screen.findByTestId('agent-input-provider-usage-out-of-date')).toBeTruthy();
        await screen.unmount();
    });

    it('does not invent a date when the first check failed', async () => {
        const screen = await renderScreen(<ProviderUsageDetails
            viewModel={{ ...gauge('work'), outOfDate: { readingAtMs: null, failedAtMs: 5_000 } }} />);
        expect(screen.findByTestId('agent-input-provider-usage-out-of-date')).toBeTruthy();
        expect(screen.getTextContent()).not.toContain(new Date(0).toLocaleString());
        await screen.unmount();
    });

    it('hides the spend row when requested and keeps the included allowance visible', async () => {
        const store = getStorage();
        const originalSettings = store.getState().settings;
        const screen = await renderScreen(<ProviderUsageDetails viewModel={gauge('work')} />);
        try {
            expect(screen.findByTestId('agent-input-provider-usage-meter:extra_usage')).toBeTruthy();
            expect(screen.findByTestId('agent-input-provider-usage-meter:spend')).toBeTruthy();
            await act(async () => store.setState({ settings: { ...originalSettings, showProviderUsageSpendMeter: false } }));
            expect(screen.findByTestId('agent-input-provider-usage-meter:extra_usage')).toBeNull();
            expect(screen.findByTestId('agent-input-provider-usage-meter:spend')).toBeNull();
            expect(screen.findByTestId('agent-input-provider-usage-meter:weekly')).toBeTruthy();
        } finally {
            await screen.unmount();
            store.setState({ settings: originalSettings });
        }
    });

    it('keeps a partly used quota as a remaining-first bar', async () => {
        const screen = await renderScreen(<ProviderUsageDetails viewModel={gauge('work', 30)} />);
        const fill = screen.findByTestId('agent-input-provider-usage-meter-bar:weekly:fill');
        if (!fill) throw new Error('Expected the weekly quota meter fill');

        expect(fill.props.style).toContainEqual(expect.objectContaining({ width: '70%' }));
        await screen.unmount();
    });

    it('appears only for the queried native account and disappears when fresh usage arrives', async () => {
        api.request.mockResolvedValue(true);
        api.get.mockResolvedValue({
            snapshot: { recordId, fetchedAtMs: Date.now(), providerId: 'codex' },
            metadata: { fetchedAt: Date.now(), staleAfterMs: 60_000, status: 'ok' },
        });
        const screen = await renderScreen(<>
            <ProviderUsageDetails viewModel={gauge(`acct:${recordId}`)} />
            <ProviderUsageDetails viewModel={gauge('acct:paug_v1_ijklmnop')} />
        </>);
        expect(screen.findAllByType(ActivitySpinner)).toHaveLength(0);
        let done!: Promise<boolean>;
        await act(async () => {
            done = refreshProviderAccountUsage({ credentials: auth.credentials, credentialScope, recordId, mode: 'plain' });
        });
        expect(screen.findAllByType(ActivitySpinner)).toHaveLength(1);
        await act(async () => { await vi.advanceTimersByTimeAsync(3_000); await done; });
        expect(screen.findAllByType(ActivitySpinner)).toHaveLength(0);
        await screen.unmount();
    });

    it('stops showing a connected-account refresh when the request fails', async () => {
        let rejectRequest!: (error: Error) => void;
        api.requestQuota.mockImplementation(() => new Promise((_resolve, reject) => { rejectRequest = reject; }));
        const screen = await renderScreen(<ProviderUsageDetails viewModel={gauge('work')} />);
        expect(screen.findAllByType(ActivitySpinner)).toHaveLength(0);
        let done!: Promise<void>;
        await act(async () => {
            done = refreshQuotaSnapshot(buildQuotaSnapshotScopeKey(credentialScope, 'openai-codex', 'work'), {
                credentials: auth.credentials, credentialScope, serviceId: 'openai-codex', profileId: 'work',
                resolveAccountMode: async () => 'plain',
            });
        });
        expect(screen.findAllByType(ActivitySpinner)).toHaveLength(1);
        await act(async () => { rejectRequest(new Error('offline')); await done; });
        expect(screen.findAllByType(ActivitySpinner)).toHaveLength(0);
        await screen.unmount();
    });

    it('stops showing a native refresh when its request never responds', async () => {
        let requestSignal: AbortSignal | undefined;
        api.request.mockImplementation((_credentials: unknown, _params: unknown, opts?: { signal?: AbortSignal }) => {
            requestSignal = opts?.signal;
            return new Promise<boolean>(() => {});
        });
        const screen = await renderScreen(<ProviderUsageDetails viewModel={gauge(`acct:${recordId}`)} />);
        let settled!: Promise<string>;
        await act(async () => {
            const done = refreshProviderAccountUsage({ credentials: auth.credentials, credentialScope, recordId, mode: 'plain' });
            settled = done.then(() => 'resolved', () => 'rejected');
        });
        expect(screen.findAllByType(ActivitySpinner)).toHaveLength(1);

        await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
        expect(screen.findAllByType(ActivitySpinner)).toHaveLength(0);
        await expect(settled).resolves.toBe('rejected');
        expect(requestSignal?.aborted).toBe(true);
        await screen.unmount();
    });

    it('stops showing a connected-account refresh when its request never responds', async () => {
        let requestSignal: AbortSignal | undefined;
        api.requestQuota.mockImplementation((_credentials: unknown, _params: unknown, opts?: { signal?: AbortSignal }) => {
            requestSignal = opts?.signal;
            return new Promise<boolean>(() => {});
        });
        const screen = await renderScreen(<ProviderUsageDetails viewModel={gauge('work')} />);
        const key = buildQuotaSnapshotScopeKey(credentialScope, 'openai-codex', 'work');
        let done!: Promise<void>;
        await act(async () => {
            done = refreshQuotaSnapshot(key, {
                credentials: auth.credentials, credentialScope, serviceId: 'openai-codex', profileId: 'work',
                resolveAccountMode: async () => 'plain',
            });
        });
        expect(screen.findAllByType(ActivitySpinner)).toHaveLength(1);

        await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
        expect(screen.findAllByType(ActivitySpinner)).toHaveLength(0);
        await done;
        expect(requestSignal?.aborted).toBe(true);
        await screen.unmount();
    });
});
