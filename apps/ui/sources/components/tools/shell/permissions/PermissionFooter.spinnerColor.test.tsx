import React from 'react';
import { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@/dev/testkit';
import { ActivitySpinner } from '@/components/ui/feedback/ActivitySpinner';
import { lightTheme } from '@/theme';
import { installPermissionShellCommonModuleMocks } from './permissionShellTestHelpers';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@expo/vector-icons', () => ({
    Ionicons: 'Ionicons',
}));

// A decision that never settles keeps the pressed button in its loading state.
vi.mock('@/sync/ops', () => ({
    sessionAllow: vi.fn(() => new Promise(() => {})),
    sessionAllowWithPermissionUpdates: vi.fn(() => new Promise(() => {})),
    sessionDeny: vi.fn(() => new Promise(() => {})),
    sessionAbort: vi.fn(() => new Promise(() => {})),
}));

vi.mock('@/sync/sync', () => ({
    sync: {
        sendMessage: vi.fn(async () => {}),
    },
}));

installPermissionShellCommonModuleMocks({
    // On web, Unistyles gives stylesheets `var(--…)` references while `useUnistyles()` gives real
    // colors. The spinner paints into an SVG image, where page CSS variables do not resolve.
    unistyles: async () => {
        const { createUnistylesMock } = await import('@/dev/testkit/mocks/unistyles');
        const runtime = await createUnistylesMock();
        const cssVariables = await createUnistylesMock({
            theme: {
                colors: {
                    permissionButton: {
                        allow: { text: 'var(--allow-text)' },
                        deny: { text: 'var(--deny-text)' },
                        allowAll: { text: 'var(--allow-all-text)' },
                    },
                },
            },
        });
        return { ...runtime, StyleSheet: cssVariables.StyleSheet };
    },
});

vi.mock('@/agents/catalog/resolve', () => ({
    resolveAgentIdForPermissionUi: () => 'codex',
}));

vi.mock('@/agents/catalog/permissionUiCopy', () => ({
    getPermissionFooterCopy: () => ({
        protocol: 'codexDecision',
        yesAlwaysAllowCommandKey: 'codex.permissions.yesAlwaysAllowCommand',
        yesForSessionKey: 'codex.permissions.yesForSession',
        stopKey: 'codex.permissions.stop',
    }),
}));

describe('PermissionFooter loading spinner color', () => {
    it.each([
        ['permission-footer.allow', lightTheme.colors.permissionButton.allow.text],
        ['permission-footer.allow-for-session', lightTheme.colors.permissionButton.allow.text],
        ['permission-footer.deny', lightTheme.colors.permissionButton.deny.text],
    ])('gives the %s spinner a real theme color', async (testID, expectedColor) => {
        const { PermissionFooter } = await import('./PermissionFooter');
        const screen = await renderScreen(React.createElement(PermissionFooter, {
            permission: { id: testID, status: 'pending' },
            sessionId: 's1',
            toolName: 'execute',
            toolInput: { command: 'pwd' },
            metadata: { flavor: 'codex' },
        }));

        // Not awaited: the press handler only settles once the never-settling decision does.
        await act(async () => {
            void screen.findByProps({ testID }).props.onPress();
        });

        expect(screen.tree.root.findByType(ActivitySpinner).props.color).toBe(expectedColor);
    });
});
