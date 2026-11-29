import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderScreen, standardCleanup } from '@/dev/testkit';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const resolveWorkspaceFaviconMock = vi.hoisted(() => vi.fn());
vi.mock('@/sync/ops/workspaceFavicon', () => ({ resolveWorkspaceFavicon: resolveWorkspaceFaviconMock }));

function found(relativePath: string) {
    return { status: 'found', uri: `data:image/svg+xml;base64,${relativePath}`, relativePath };
}

describe('useWorkspaceFavicon', () => {
    afterEach(() => {
        resolveWorkspaceFaviconMock.mockReset();
        standardCleanup();
    });

    async function renderProbe(initial: { workspacePath: string; relativePath?: string }) {
        const { useWorkspaceFavicon } = await import('./useWorkspaceFavicon');
        const seen: Array<string | null> = [];
        let setParams!: (next: { workspacePath: string; relativePath?: string }) => void;
        function Probe() {
            const [params, set] = React.useState(initial);
            setParams = set;
            const favicon = useWorkspaceFavicon({ enabled: true, serverId: 's', machineId: 'm', ...params });
            seen.push(favicon?.relativePath ?? null);
            return null;
        }
        const screen = await renderScreen(<Probe />);
        return { screen, seen, rerender: (next: { workspacePath: string; relativePath?: string }) => setParams(next) };
    }

    it('keeps the settled icon while a same-workspace path change resolves, then publishes the replacement', async () => {
        let finishSecond!: (value: unknown) => void;
        resolveWorkspaceFaviconMock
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
        resolveWorkspaceFaviconMock
            .mockResolvedValueOnce(found('a.svg'))
            .mockReturnValueOnce(new Promise(() => {}));
        const { screen, seen, rerender } = await renderProbe({ workspacePath: '/one' });
        await act(async () => {});
        expect(seen.at(-1)).toBe('a.svg');

        await act(async () => { rerender({ workspacePath: '/two' }); });
        expect(seen.at(-1)).toBeNull();
        await screen.unmount();
    });
});
