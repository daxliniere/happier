import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderScreen, standardCleanup } from '@/dev/testkit';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const machineRpc = vi.hoisted(() => vi.fn());
vi.mock('@/sync/runtime/orchestration/serverScopedRpc/serverScopedMachineRpc', () => ({
    machineRpcWithServerScope: machineRpc,
}));

function found(relativePath: string, contentBase64 = 'aWNvbg==') {
    return { success: true, found: true, relativePath, mimeType: 'image/svg+xml', contentBase64, sizeBytes: 4 };
}

describe('useWorkspaceFavicon', () => {
    afterEach(async () => {
        machineRpc.mockReset();
        const { clearWorkspaceFaviconCacheForTests } = await import('@/sync/ops/workspaceFavicon');
        clearWorkspaceFaviconCacheForTests();
        standardCleanup();
    });

    async function renderProbe(initial: { workspacePath: string; relativePath?: string }) {
        const { useWorkspaceFavicon } = await import('./useWorkspaceFavicon');
        const seen: Array<string | null> = [];
        const seenUris: Array<string | null> = [];
        let setParams!: (next: { workspacePath: string; relativePath?: string }) => void;
        function Probe() {
            const [params, set] = React.useState(initial);
            setParams = set;
            const favicon = useWorkspaceFavicon({ enabled: true, serverId: 's', machineId: 'm', ...params });
            seen.push(favicon?.relativePath ?? null);
            seenUris.push(favicon?.uri ?? null);
            return null;
        }
        const screen = await renderScreen(<Probe />);
        return { screen, seen, seenUris, rerender: (next: { workspacePath: string; relativePath?: string }) => setParams(next) };
    }

    it('keeps the settled icon while a same-workspace path change resolves, then publishes the replacement', async () => {
        let finishSecond!: (value: unknown) => void;
        machineRpc
            .mockResolvedValueOnce(found('a.svg'))
            .mockReturnValueOnce(new Promise((resolve) => { finishSecond = resolve; }));
        const { screen, seen, rerender } = await renderProbe({ workspacePath: '/repo', relativePath: 'a.svg' });
        await act(async () => {});
        expect(seen.at(-1)).toBe('a.svg');

        await act(async () => { rerender({ workspacePath: '/repo', relativePath: 'b.svg' }); });
        expect(seen.at(-1)).toBe('a.svg');

        await act(async () => { finishSecond(found('b.svg')); });
        expect(seen.at(-1)).toBe('b.svg');
        await screen.unmount();
    });

    it('does not show one workspace icon for a different workspace while it resolves', async () => {
        machineRpc
            .mockResolvedValueOnce(found('a.svg'))
            .mockReturnValueOnce(new Promise(() => {}));
        const { screen, seen, rerender } = await renderProbe({ workspacePath: '/one' });
        await act(async () => {});
        expect(seen.at(-1)).toBe('a.svg');

        await act(async () => { rerender({ workspacePath: '/two' }); });
        expect(seen.at(-1)).toBeNull();
        await screen.unmount();
    });

    it('shows newly read bytes after saving the same icon path', async () => {
        machineRpc
            .mockResolvedValueOnce(found('icon.svg', 'b2xk'))
            .mockResolvedValueOnce(found('icon.svg', 'bmV3'));
        const { screen, seenUris } = await renderProbe({ workspacePath: '/repo', relativePath: 'icon.svg' });
        try {
            await act(async () => {});
            expect(seenUris.at(-1)).toBe('data:image/svg+xml;base64,b2xk');
            const { resolveWorkspaceFavicon } = await import('@/sync/ops/workspaceFavicon');
            await act(async () => {
                await resolveWorkspaceFavicon({
                    serverId: 's', machineId: 'm', workspacePath: '/repo', relativePath: 'icon.svg', refresh: true,
                });
            });
            expect(seenUris.at(-1)).toBe('data:image/svg+xml;base64,bmV3');
        } finally {
            await screen.unmount();
        }
    });
});
