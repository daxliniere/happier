import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderHook, standardCleanup } from '@/dev/testkit';

const tauriState = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('@/utils/platform/tauri', () => ({
    isTauriDesktop: () => true,
    invokeTauri: (command: string, args?: Record<string, unknown>) => tauriState.invoke(command, args),
    listenTauriEvent: async () => async () => {},
}));

describe('useDesktopWindowChromePolicy', () => {
    afterEach(() => {
        standardCleanup();
        tauriState.invoke.mockReset();
        vi.resetModules();
    });

    it('starts a remounted reader from the last known policy, so window chrome does not blink out', async () => {
        tauriState.invoke.mockResolvedValue({ strategy: 'custom-controls' });
        const { useDesktopWindowChromePolicy } = await import('./useDesktopWindowChromePolicy');

        const first = await renderHook(() => useDesktopWindowChromePolicy());
        expect(first.getCurrent().strategy).toBe('custom-controls');
        await first.unmount();

        // A slow native read must not leave the new reader without chrome in the meantime.
        tauriState.invoke.mockReturnValue(new Promise(() => {}));
        const second = await renderHook(() => useDesktopWindowChromePolicy());
        expect(second.getCurrent().strategy).toBe('custom-controls');
    });
});
