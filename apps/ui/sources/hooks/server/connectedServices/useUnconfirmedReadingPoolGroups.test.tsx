import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderHook, standardCleanup } from '@/dev/testkit';
import { useUnconfirmedReadingPoolGroups } from './useUnconfirmedReadingPoolGroups';

const { auth, server, listGroups } = vi.hoisted(() => ({
    auth: { credentials: { token: 'first', secret: 'test' } },
    server: { serverId: 'first', serverUrl: 'https://first.example', generation: 1 },
    listGroups: vi.fn(),
}));
vi.mock('@/auth/context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/server/useActiveServerSnapshot', () => ({ useActiveServerSnapshot: () => server }));
vi.mock('@/sync/domains/server/serverRuntime', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/sync/domains/server/serverRuntime')>(),
    getActiveServerSnapshot: () => server,
}));
vi.mock('@/sync/api/account/apiConnectedServiceAuthGroupsV3', () => ({ listConnectedServiceAuthGroupsV3: listGroups }));

afterEach(() => {
    auth.credentials = { token: 'first', secret: 'test' };
    Object.assign(server, { serverId: 'first', serverUrl: 'https://first.example', generation: 1 });
    listGroups.mockReset();
    standardCleanup();
});

const claude = { serviceId: 'claude-subscription', failedAtMs: 200 };
const codex = { serviceId: 'openai-codex', failedAtMs: 300 };

describe('pool evidence for unconfirmed readings', () => {
    it('does not fetch an unchanged service again when a different service appears or is removed', async () => {
        let resolveFirst!: (groups: unknown[]) => void;
        listGroups.mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve; })).mockResolvedValue([]);
        const hook = await renderHook(useUnconfirmedReadingPoolGroups, { initialProps: [claude] });
        await hook.rerender([claude, codex]);
        expect(listGroups.mock.calls.map(([, input]) => input.serviceId)).toEqual([claude.serviceId, codex.serviceId]);
        resolveFirst([]);
        await hook.rerender([claude]);
        expect(hook.getCurrent().has(claude.serviceId)).toBe(true);
        expect(listGroups).toHaveBeenCalledTimes(2);
        await hook.rerender([{ ...claude, failedAtMs: 400 }]);
        expect(listGroups).toHaveBeenCalledTimes(3);
        await hook.unmount();
    });

    it.each(['credentials', 'server'] as const)('discards the previous %s evidence when a replacement lookup fails', async (scope) => {
        listGroups.mockResolvedValueOnce([]).mockRejectedValue(new Error('unavailable'));
        const hook = await renderHook(useUnconfirmedReadingPoolGroups, { initialProps: [claude] });
        expect(hook.getCurrent().has(claude.serviceId)).toBe(true);
        if (scope === 'credentials') auth.credentials = { token: 'second', secret: 'test' };
        else Object.assign(server, { serverId: 'second', serverUrl: 'https://second.example', generation: 2 });
        await hook.rerender();
        expect(hook.getCurrent().has(claude.serviceId)).toBe(false);
        expect(listGroups).toHaveBeenCalledTimes(2);
        await hook.unmount();
    });
});
