import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RPC_METHODS } from '@happier-dev/protocol/rpc';

const machineRpcWithServerScopeMock = vi.hoisted(() => vi.fn());

vi.mock('@/sync/runtime/orchestration/serverScopedRpc/serverScopedMachineRpc', () => ({
    machineRpcWithServerScope: machineRpcWithServerScopeMock,
}));

describe('workspaceFavicon ops', () => {
    beforeEach(async () => {
        machineRpcWithServerScopeMock.mockReset();
        const mod = await import('./workspaceFavicon');
        mod.clearWorkspaceFaviconCacheForTests();
    });

    it('resolves a workspace favicon over machine RPC and caches the data URI by workspace target', async () => {
        machineRpcWithServerScopeMock.mockResolvedValueOnce({
            success: true,
            found: true,
            relativePath: 'public/favicon.svg',
            mimeType: 'image/svg+xml',
            contentBase64: 'PHN2Zy8+',
            sizeBytes: 6,
        });

        const { resolveWorkspaceFavicon } = await import('./workspaceFavicon');
        const first = await resolveWorkspaceFavicon({
            serverId: 'server-a',
            machineId: 'machine-a',
            workspacePath: '/repo',
            enabled: true,
        });
        const second = await resolveWorkspaceFavicon({
            serverId: 'server-a',
            machineId: 'machine-a',
            workspacePath: '/repo',
            enabled: true,
        });

        expect(machineRpcWithServerScopeMock).toHaveBeenCalledTimes(1);
        expect(machineRpcWithServerScopeMock).toHaveBeenCalledWith(expect.objectContaining({
            serverId: 'server-a',
            machineId: 'machine-a',
            method: RPC_METHODS.WORKSPACE_FAVICON_RESOLVE,
            payload: { workspacePath: '/repo' },
        }));
        expect(first).toEqual({
            status: 'found',
            uri: 'data:image/svg+xml;base64,PHN2Zy8+',
            relativePath: 'public/favicon.svg',
        });
        expect(second).toEqual(first);
    });

    it('caches missing favicons and skips RPC when disabled', async () => {
        machineRpcWithServerScopeMock.mockResolvedValueOnce({ success: true, found: false });

        const { resolveWorkspaceFavicon } = await import('./workspaceFavicon');
        await expect(resolveWorkspaceFavicon({
            serverId: 'server-a',
            machineId: 'machine-a',
            workspacePath: '/repo',
            enabled: true,
        })).resolves.toEqual({ status: 'missing' });
        await expect(resolveWorkspaceFavicon({
            serverId: 'server-a',
            machineId: 'machine-a',
            workspacePath: '/repo',
            enabled: true,
        })).resolves.toEqual({ status: 'missing' });
        await expect(resolveWorkspaceFavicon({
            serverId: 'server-a',
            machineId: 'machine-a',
            workspacePath: '/repo',
            enabled: false,
        })).resolves.toEqual({ status: 'disabled' });

        expect(machineRpcWithServerScopeMock).toHaveBeenCalledTimes(1);
    });

    it('sends a custom relative icon path and rejects an older daemon’s auto-detected answer', async () => {
        machineRpcWithServerScopeMock
            .mockResolvedValueOnce({
                success: true,
                found: true,
                relativePath: 'assets/project.png',
                mimeType: 'image/png',
                contentBase64: 'aWNvbg==',
                sizeBytes: 4,
            })
            .mockResolvedValueOnce({
                success: true,
                found: true,
                relativePath: 'favicon.ico',
                mimeType: 'image/x-icon',
                contentBase64: 'b2xk',
                sizeBytes: 3,
            });

        const { resolveWorkspaceFavicon } = await import('./workspaceFavicon');
        await expect(resolveWorkspaceFavicon({
            serverId: 'server-a',
            machineId: 'machine-a',
            workspacePath: '/repo',
            relativePath: 'assets/project.png',
            enabled: true,
        })).resolves.toMatchObject({ status: 'found', relativePath: 'assets/project.png' });
        await expect(resolveWorkspaceFavicon({
            serverId: 'server-a',
            machineId: 'machine-a',
            workspacePath: '/repo',
            relativePath: 'assets/project.png',
            enabled: true,
        })).resolves.toMatchObject({ status: 'found', relativePath: 'assets/project.png' });
        const missingInput = {
            serverId: 'server-a',
            machineId: 'machine-a',
            workspacePath: '/repo',
            relativePath: 'assets/missing.png',
            enabled: true,
        } as const;
        await expect(resolveWorkspaceFavicon(missingInput)).resolves.toEqual({ status: 'missing' });

        expect(machineRpcWithServerScopeMock).toHaveBeenCalledTimes(2);
        expect(machineRpcWithServerScopeMock).toHaveBeenNthCalledWith(1, expect.objectContaining({
            payload: { workspacePath: '/repo', relativePath: 'assets/project.png' },
        }));
        expect(machineRpcWithServerScopeMock).toHaveBeenNthCalledWith(2, expect.objectContaining({
            payload: { workspacePath: '/repo', relativePath: 'assets/missing.png' },
        }));
    });

    it('asks the daemon again for an explicit icon path that was missing, and shares in-flight requests', async () => {
        const input = { serverId: 'server-a', machineId: 'machine-a', workspacePath: '/repo', relativePath: 'assets/new.png', enabled: true } as const;
        machineRpcWithServerScopeMock
            .mockResolvedValueOnce({ success: true, found: false })
            .mockResolvedValueOnce({
                success: true, found: true, relativePath: 'assets/new.png', mimeType: 'image/png', contentBase64: 'aWNvbg==', sizeBytes: 4,
            });

        const { resolveWorkspaceFavicon } = await import('./workspaceFavicon');
        const [a, b] = await Promise.all([resolveWorkspaceFavicon(input), resolveWorkspaceFavicon(input)]);
        expect(a).toEqual({ status: 'missing' });
        expect(b).toEqual({ status: 'missing' });
        expect(machineRpcWithServerScopeMock).toHaveBeenCalledTimes(1);

        await expect(resolveWorkspaceFavicon(input)).resolves.toMatchObject({ status: 'found', relativePath: 'assets/new.png' });
        expect(machineRpcWithServerScopeMock).toHaveBeenCalledTimes(2);
    });

    it('revalidates a previously found icon when saving its path', async () => {
        const input = { serverId: 'server-a', machineId: 'machine-a', workspacePath: '/repo', relativePath: 'assets/icon.png' };
        machineRpcWithServerScopeMock
            .mockResolvedValueOnce({
                success: true, found: true, relativePath: 'assets/icon.png', mimeType: 'image/png', contentBase64: 'aWNvbg==', sizeBytes: 4,
            })
            .mockResolvedValueOnce({ success: true, found: false });
        const { resolveWorkspaceFavicon } = await import('./workspaceFavicon');
        await expect(resolveWorkspaceFavicon(input)).resolves.toMatchObject({ status: 'found' });
        await expect(resolveWorkspaceFavicon({ ...input, refresh: true })).resolves.toEqual({ status: 'missing' });
    });
});
