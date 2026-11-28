import * as React from 'react';
import { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_LOCK_ACCOUNT_LOCK_ROUTES, APP_LOCK_RECOVERY_ROUTES } from '@happier-dev/protocol';

import { renderScreen } from '@/dev/testkit';
import { installSettingsViewCommonModuleMocks } from '../settingsViewTestHelpers';

const boundary = vi.hoisted(() => ({
    serverFetch: vi.fn(),
    prompt: vi.fn<(...args: unknown[]) => Promise<string | null>>(async () => null),
    alert: vi.fn(),
}));

installSettingsViewCommonModuleMocks({
    text: async () => {
        const { createTextModuleMock } = await import('@/dev/testkit/mocks/text');
        return createTextModuleMock({ translate: (key) => key });
    },
    modal: async () => {
        const { createModalModuleMock } = await import('@/dev/testkit/mocks/modal');
        return createModalModuleMock({ spies: boundary }).module;
    },
});
// Keep the screen, app-lock state, validation and API adapter real below HTTP/native boundaries.
vi.mock('@/sync/http/client', () => ({ serverFetch: boundary.serverFetch }));
vi.mock('@/sync/domains/state/storageStore', async () => {
    const { createReactiveStorageStoreMock } = await import('@/dev/testkit/mocks/storage');
    const { localSettingsDefaults } = await import('@/sync/domains/settings/localSettings');
    const { settingsDefaults } = await import('@/sync/domains/settings/settings');
    const storage = createReactiveStorageStoreMock({ settings: settingsDefaults, localSettings: localSettingsDefaults });
    return { storage, getStorage: () => storage };
});

const savedMail = {
    recoveryEmail: 'recipient@example.com',
    host: 'smtp.example.com', port: 587, security: 'starttls', username: 'smtp-user',
    fromAddress: 'sender@example.com', hasPassword: true,
};

const { AppLockSettingsView } = await import('./AppLockSettingsView');

/**
 * Press handlers fire and forget, and the password check yields to the UI with a real timer,
 * so a press can return before its guarded action finishes. Wait for the outcome instead.
 */
async function untilSettled(assertion: () => void): Promise<void> {
    // Short act steps let React commit the action's state updates between checks.
    for (let attempt = 0; ; attempt += 1) {
        try {
            assertion();
            return;
        } catch (error) {
            if (attempt >= 100) throw error;
        }
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));
        });
    }
}

describe('App lock test email recipient', () => {
    beforeEach(async () => {
        vi.stubGlobal('BroadcastChannel', undefined);
        boundary.prompt.mockClear();
        boundary.alert.mockClear();
        boundary.serverFetch.mockReset();
        boundary.serverFetch.mockImplementation(async (path: string) => {
            if (path === '/v1/features') return Response.json({ features: {
                appLock: { emailRecovery: { enabled: true } },
            } });
            if (path === APP_LOCK_RECOVERY_ROUTES.mailSettings) {
                return Response.json({ settings: savedMail });
            }
            if (path === APP_LOCK_RECOVERY_ROUTES.mailSettingsTest) return Response.json({ ok: true });
            throw new Error(`Unexpected request: ${path}`);
        });
        vi.stubGlobal('fetch', vi.fn(async () => Response.json({ features: {
            appLock: { emailRecovery: { enabled: true } },
        } })));
        const { deactivateAppLock } = await import('@/auth/appLock/appLockRuntime');
        await deactivateAppLock();
    });

    it('uses the saved account-wide recovery recipient without prompting or sending to the SMTP sender', async () => {
        const screen = await renderScreen(<AppLockSettingsView />);
        await screen.pressByTestIdAsync('app-lock-mail-test');
        expect(boundary.prompt).not.toHaveBeenCalled();
        expect(boundary.serverFetch).toHaveBeenCalledWith(APP_LOCK_RECOVERY_ROUTES.mailSettingsTest,
            expect.objectContaining({ body: JSON.stringify({}) }), {});
    });

    it('keeps the test button visible and disabled without a saved valid recipient', async () => {
        boundary.serverFetch.mockImplementation(async (path: string) => {
            if (path === '/v1/features') return Response.json({ features: { appLock: { emailRecovery: { enabled: true } } } });
            if (path === APP_LOCK_RECOVERY_ROUTES.mailSettings) return Response.json({ settings: { ...savedMail, recoveryEmail: null } });
            throw new Error(`Unexpected request: ${path}`);
        });
        const screen = await renderScreen(<AppLockSettingsView />);
        expect(screen.findByTestId('app-lock-mail-test')?.props.disabled).toBe(true);
        expect(screen.findByTestId('app-lock-settings-email')).not.toBeNull();
    });

    it('sends Test Email with no recipient body; the server uses its shared saved address', async () => {
        const screen = await renderScreen(<AppLockSettingsView />);
        await screen.pressByTestIdAsync('app-lock-mail-test');
        expect(boundary.serverFetch).toHaveBeenCalledWith(APP_LOCK_RECOVERY_ROUTES.mailSettingsTest,
            expect.objectContaining({ body: JSON.stringify({}) }), {});
        expect(boundary.prompt).not.toHaveBeenCalled();
    });

    it('saves the recovery address with the account-wide mail settings', async () => {
        const screen = await renderScreen(<AppLockSettingsView />);
        await act(async () => {
            screen.changeTextByTestId('app-lock-settings-email', 'new-recipient@example.net');
        });
        await screen.pressByTestIdAsync('app-lock-mail-save');
        expect(boundary.serverFetch).toHaveBeenCalledWith(APP_LOCK_RECOVERY_ROUTES.mailSettings,
            expect.objectContaining({
                method: 'PUT',
                body: expect.stringContaining('"recoveryEmail":"new-recipient@example.net"'),
            }), {});
    });

    it('requires the current device password before changing recovery settings', async () => {
        const { createAppLockKeys } = await import('@/auth/appLock/appLockCrypto');
        const { activateAppLock } = await import('@/auth/appLock/appLockRuntime');
        const keys = await createAppLockKeys('current-password', { N: 1024, r: 8, p: 1 });
        await activateAppLock({
            v: 1, lockId: 'lock_0123456789abcdefghijkl', email: savedMail.recoveryEmail,
            serverUrl: 'https://relay.example.test', wrapped: keys.wrapped, autoLockMinutes: 5, biometric: false,
        }, keys.dataKey);
        const screen = await renderScreen(<AppLockSettingsView />);
        await act(async () => { screen.changeTextByTestId('app-lock-settings-email', 'new-recipient@example.net'); });
        boundary.prompt.mockResolvedValueOnce('wrong-password');
        await screen.pressByTestIdAsync('app-lock-mail-save');
        expect(boundary.prompt).toHaveBeenCalled();
        expect(boundary.serverFetch.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);

        boundary.prompt.mockResolvedValueOnce('current-password');
        await screen.pressByTestIdAsync('app-lock-mail-save');
        await untilSettled(() => expect(boundary.serverFetch.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1));

        // A password proof begun while unlocked cannot survive a re-lock during derivation.
        const runtime = await import('@/auth/appLock/appLockRuntime');
        boundary.prompt.mockImplementationOnce(async () => {
            const checking = runtime.verifyAppLockPassword('current-password');
            runtime.lockAppLock();
            expect(await checking).toBe(false);
            return 'current-password';
        });
        await screen.pressByTestIdAsync('app-lock-mail-save');
        await untilSettled(() => expect(boundary.alert.mock.calls.filter(([, message]) => message === 'appLock.wrongPassword')).toHaveLength(2));
        expect(boundary.serverFetch.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
    });

    it('shows the turn-off row as busy while the lock is being turned off', async () => {
        const { createAppLockKeys } = await import('@/auth/appLock/appLockCrypto');
        const { activateAppLock } = await import('@/auth/appLock/appLockRuntime');
        const keys = await createAppLockKeys('current-password', { N: 1024, r: 8, p: 1 });
        await activateAppLock({
            v: 1, lockId: 'lock_0123456789abcdefghijkl', email: savedMail.recoveryEmail,
            serverUrl: 'https://relay.example.test', wrapped: keys.wrapped, autoLockMinutes: 5, biometric: false,
        }, keys.dataKey);
        const screen = await renderScreen(<AppLockSettingsView />);
        let releaseRelay: () => void = () => {};
        const relayHeld = new Promise<void>((resolve) => { releaseRelay = resolve; });
        const readBusy = () => screen.findHostByTestId('app-lock-settings-turn-off')?.props.accessibilityState?.busy;
        const fetchFeatures = boundary.serverFetch.getMockImplementation()!;
        // The password box must be gone before the check blocks the JavaScript thread: closing it
        // needs JavaScript (start of the fade, then a removal timer), so the work waits for the close.
        let promptAnsweredAt = 0;
        let workStartedAt = 0;
        boundary.prompt.mockImplementationOnce(async () => {
            promptAnsweredAt = performance.now();
            return 'current-password';
        });
        boundary.serverFetch.mockImplementation(async (path: string, init?: RequestInit) => {
            if (path === APP_LOCK_RECOVERY_ROUTES.remove) {
                workStartedAt = performance.now();
                await relayHeld;
                return Response.json({ ok: true });
            }
            return await fetchFeatures(path, init);
        });

        await screen.pressByTestIdAsync('app-lock-settings-turn-off');

        // Busy while the check and relay call run; the row is gone once the lock is off.
        await untilSettled(() => expect(workStartedAt).toBeGreaterThan(0));
        await untilSettled(() => expect(readBusy()).toBe(true));
        releaseRelay();
        await untilSettled(() => expect(boundary.alert).toHaveBeenCalledWith('appLock.settingsTitle', 'appLock.turnedOff'));
        const { motionTokens } = await import('@/components/ui/motion/motionTokens');
        expect(workStartedAt - promptAnsweredAt).toBeGreaterThanOrEqual(motionTokens.overlay.modal.exitMs);
    });

    it('keeps the shared mail editor current after the guarded recovery-email change', async () => {
        const { createAppLockKeys } = await import('@/auth/appLock/appLockCrypto');
        const { activateAppLock } = await import('@/auth/appLock/appLockRuntime');
        const keys = await createAppLockKeys('current-password', { N: 1024, r: 8, p: 1 });
        await activateAppLock({
            v: 1, lockId: 'lock_0123456789abcdefghijkl', email: savedMail.recoveryEmail,
            serverUrl: 'https://relay.example.test', wrapped: keys.wrapped, autoLockMinutes: 5, biometric: false,
        }, keys.dataKey);
        boundary.serverFetch.mockImplementation(async (path: string, init?: RequestInit) => {
            if (path === '/v1/features') return Response.json({ features: {
                appLock: { emailRecovery: { enabled: true } },
            } });
            if (path === APP_LOCK_RECOVERY_ROUTES.mailSettings && init?.method === 'GET') {
                return Response.json({ settings: savedMail });
            }
            return Response.json({ ok: true });
        });
        const screen = await renderScreen(<AppLockSettingsView />);
        boundary.prompt.mockResolvedValueOnce('current-password').mockResolvedValueOnce('updated@example.net');
        await screen.pressByTestIdAsync('app-lock-change-email');
        await untilSettled(() => expect(screen.findByTestId('app-lock-settings-email')?.props.value).toBe('updated@example.net'));
        boundary.prompt.mockResolvedValueOnce('current-password');
        await screen.pressByTestIdAsync('app-lock-mail-save');
        await untilSettled(() => expect(boundary.serverFetch.mock.calls.filter(([, init]) => init?.method === 'PUT').at(-1)?.[1]?.body)
            .toContain('"recoveryEmail":"updated@example.net"'));
    });

    it('keeps Test Email disabled until server settings have been saved, even with a valid recipient', async () => {
        boundary.serverFetch.mockImplementation(async (path: string) => {
            if (path === APP_LOCK_RECOVERY_ROUTES.mailSettings) return Response.json({ settings: null });
            throw new Error(`Unexpected request: ${path}`);
        });
        const screen = await renderScreen(<AppLockSettingsView />);
        expect(screen.findByTestId('app-lock-mail-test')?.props.disabled).toBe(true);
    });
    function relayWithAccountLock(lock: unknown) {
        boundary.serverFetch.mockImplementation(async (path: string) => {
            if (path === '/v1/features') return Response.json({ features: { appLock: { emailRecovery: { enabled: true } } } });
            if (path === APP_LOCK_RECOVERY_ROUTES.mailSettings) return Response.json({ settings: savedMail });
            if (path === APP_LOCK_ACCOUNT_LOCK_ROUTES.accountLock) return Response.json({ lock });
            throw new Error(`Unexpected request: ${path}`);
        });
    }

    it('offers to turn the lock on with the account password when the account already has an app lock', async () => {
        relayWithAccountLock({
            version: 2,
            kdf: { alg: 'scrypt', N: 1024, r: 8, p: 1, salt: 'c2FsdHNhbHRzYWx0' }, passwordWrappedKey: 'd3JhcHBlZA', deviceWrappedKey: 'ZGV2aWNl',
        });
        const screen = await renderScreen(<AppLockSettingsView />);
        expect(screen.findByTestId('app-lock-join-turn-on')).toBeTruthy();
        expect(screen.findByTestId('app-lock-settings-password')).toBeFalsy();
    });

    it('asks for a new password when the account has no app lock yet', async () => {
        relayWithAccountLock(null);
        const screen = await renderScreen(<AppLockSettingsView />);
        expect(screen.findByTestId('app-lock-settings-password')).toBeTruthy();
        expect(screen.findByTestId('app-lock-join-turn-on')).toBeFalsy();
    });
});
