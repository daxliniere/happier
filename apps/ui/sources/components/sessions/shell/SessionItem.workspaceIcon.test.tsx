import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderScreen, standardCleanup } from '@/dev/testkit';
import { buildSessionOrganizationLabelKey } from '@/sync/domains/session/organization/keys';
import { storage } from '@/sync/domains/state/storageStore';
import { createSessionItemTestRowModel, installSessionShellCommonModuleMocks } from './sessionShellTestHelpers';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

type SessionItemProps = Omit<
    React.ComponentProps<(typeof import('./SessionItem'))['SessionItem']>,
    'rowModel'
> & {
    rowModel?: React.ComponentProps<(typeof import('./SessionItem'))['SessionItem']>['rowModel'];
};

vi.mock('react-native-reanimated', () => ({}));
vi.mock('expo-image', () => ({ Image: 'Image' }));
const resolveWorkspaceFaviconMock = vi.hoisted(() => vi.fn());
vi.mock('@/sync/ops/workspaceFavicon', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/sync/ops/workspaceFavicon')>(),
    resolveWorkspaceFavicon: resolveWorkspaceFaviconMock,
}));
installSessionShellCommonModuleMocks({
    reactNative: async () => {
        const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
        return createReactNativeWebMock({
            Platform: { OS: 'web' },
        });
    },
    text: async () => {
        const { createTextModuleMock } = await import('@/dev/testkit/mocks/text');
        return createTextModuleMock({
            translate: (key: string) => key,
        });
    },
    modal: async () => {
        const { createModalModuleMock } = await import('@/dev/testkit/mocks/modal');
        return createModalModuleMock().module;
    },
    storage: async (importOriginal) => {
        const { createStorageModuleMock } = await import('@/dev/testkit/mocks/storage');
        return createStorageModuleMock({
            importOriginal,
            overrides: {
                useHasUnreadMessages: () => false,
                useProfile: () => ({
                    id: 'u1',
                    timestamp: 0,
                    firstName: null,
                    lastName: null,
                    username: null,
                    avatar: null,
                    linkedProviders: [],
                    connectedServices: [],
                    connectedServicesV2: [],
                    connectedServiceCredentialRevisionsV1: [],
                }),
                useSession: () => null,
            },
        });
    },
});
vi.mock('@/components/ui/forms/dropdown/DropdownMenu', () => ({
    DropdownMenu: (props: any) => React.createElement('DropdownMenu', props),
}));
vi.mock('react-native-gesture-handler', () => ({
    Swipeable: 'Swipeable',
}));
vi.mock('@/utils/sessions/sessionUtils', () => ({
    getSessionName: () => 'Session',
    getSessionSubtitle: () => 'Subtitle',
    getSessionAvatarId: () => 'avatar',
    useSessionStatus: () => ({
        isConnected: true,
        statusText: 'Connected',
        statusColor: '#000',
        statusDotColor: '#0f0',
        isPulsing: false,
    }),
}));
vi.mock('@/components/ui/avatar/Avatar', () => ({
    Avatar: 'Avatar',
}));
vi.mock('@/agents/registry/AgentIcon', () => ({
    AgentIcon: 'AgentIcon',
}));
vi.mock('@/components/ui/status/StatusDot', () => ({
    StatusDot: 'StatusDot',
}));
vi.mock('@/agents/registry/AgentIcon', () => ({
    AgentIcon: 'AgentIcon',
}));
vi.mock('@/hooks/session/useNavigateToSession', () => ({
    useNavigateToSession: () => vi.fn(),
}));
vi.mock('@/utils/platform/responsive', () => ({
    useIsTablet: () => false,
}));
vi.mock('@/hooks/ui/useHappyAction', () => ({
    useHappyAction: (_fn: unknown) => [false, vi.fn()],
}));
vi.mock('@/sync/ops', async (importOriginal) => {
    const { createSyncOpsModuleMock } = await import('@/dev/testkit/mocks/syncOps');
    return createSyncOpsModuleMock({
        importOriginal,
        overrides: {
            sessionStopWithServerScope: vi.fn(async () => ({ success: true })),
            sessionArchiveWithServerScope: vi.fn(async () => ({ success: true })),
        },
    });
});
vi.mock('./sessionPinIcons', () => ({
    PinIcon: (props: Record<string, unknown>) => React.createElement('PinIcon', props),
    PinSlashIcon: (props: Record<string, unknown>) => React.createElement('PinSlashIcon', props),
}));

describe('SessionItem project icon', () => {
    const session = {
        id: 'sess_1', seq: 1, createdAt: 1, updatedAt: 1, active: false, activeAt: 1, metadata: null, metadataVersion: 1,
        agentState: null, agentStateVersion: 1, thinking: false, thinkingAt: 0, presence: 'offline',
    } as any;
    const workspaceIcon = { serverId: 'server_a', machineId: 'machine_a', workspacePath: '/repo', relativePath: 'assets/icon.svg' };

    async function renderRow(overrides: Record<string, unknown>) {
        const { SessionItem } = await import('./SessionItem');
        const props = { session, serverId: 'server_a', selected: false, isFirst: true, isLast: true, isSingle: true, variant: 'default', compact: false } as const;
        return renderScreen(<SessionItem {...props} rowModel={createSessionItemTestRowModel(props as any, overrides)} />);
    }

    afterEach(() => {
        resolveWorkspaceFaviconMock.mockReset();
        standardCleanup();
    });

    it('shows the resolved project icon, and falls back to the provider icon (never an avatar) when the image fails to load', async () => {
        resolveWorkspaceFaviconMock.mockResolvedValue({ status: 'found', uri: 'data:image/svg+xml;base64,aWNvbg==', relativePath: 'assets/icon.svg' });
        const screen = await renderRow({ identityDisplay: 'workspaceIcon', workspaceIcon, isIdentityLoading: false });
        await act(async () => {});

        expect(resolveWorkspaceFaviconMock).toHaveBeenCalledWith(expect.objectContaining({ machineId: 'machine_a', workspacePath: '/repo', relativePath: 'assets/icon.svg' }));
        expect(screen.root.findAllByType('Image' as any)).toHaveLength(1);
        expect(screen.root.findAllByType('Avatar' as any)).toHaveLength(0);

        const image = screen.root.findAllByType('Image' as any)[0]!;
        await act(async () => {
            image.props.onError?.();
        });
        expect(screen.root.findAllByType('Image' as any)).toHaveLength(0);
        expect(screen.root.findAllByType('Avatar' as any)).toHaveLength(0);
        expect(screen.root.findAllByType('AgentIcon' as any)).toHaveLength(1);
        await screen.unmount();
    });

    it('puts the provider icon, at its usual size, beside the project icon', async () => {
        resolveWorkspaceFaviconMock.mockResolvedValue({ status: 'found', uri: 'data:image/svg+xml;base64,aWNvbg==', relativePath: 'assets/icon.svg' });
        const screen = await renderRow({ identityDisplay: 'workspaceIcon', workspaceIcon, isIdentityLoading: false });
        await act(async () => {});
        try {
            expect(screen.root.findAllByType('Image' as any)).toHaveLength(1);
            const provider = screen.root.findAllByType('AgentIcon' as any);
            expect(provider).toHaveLength(1);
            expect(provider[0]!.props.size).toBeGreaterThanOrEqual(18);
            expect(screen.root.findAll((node) => node.props?.testID === 'session-list-provider-icon-sess_1').length).toBeGreaterThan(0);
        } finally {
            await screen.unmount();
        }
    });

    it('drops only the chosen icon from session rows on a mobile layout', async () => {
        resolveWorkspaceFaviconMock.mockResolvedValue({ status: 'found', uri: 'data:image/svg+xml;base64,aWNvbg==', relativePath: 'assets/icon.svg' });
        const withoutProject = await renderRow({ identityDisplay: 'workspaceIcon', workspaceIcon, isIdentityLoading: false, mobileHiddenIcon: 'projectIcon' });
        await act(async () => {});
        try {
            expect(withoutProject.root.findAllByType('Image' as any)).toHaveLength(0);
            expect(withoutProject.root.findAllByType('AgentIcon' as any)).toHaveLength(1);
        } finally {
            await withoutProject.unmount();
        }

        const withoutProvider = await renderRow({ identityDisplay: 'workspaceIcon', workspaceIcon, isIdentityLoading: false, mobileHiddenIcon: 'providerIcon' });
        await act(async () => {});
        try {
            expect(withoutProvider.root.findAllByType('Image' as any)).toHaveLength(1);
            expect(withoutProvider.root.findAllByType('AgentIcon' as any)).toHaveLength(0);
        } finally {
            await withoutProvider.unmount();
        }
    });

    it('draws no project icon slot and no made-up avatar for a project without an icon', async () => {
        resolveWorkspaceFaviconMock.mockResolvedValue({ status: 'missing' });
        const screen = await renderRow({ identityDisplay: 'workspaceIcon', workspaceIcon, isIdentityLoading: false });
        await act(async () => {});
        try {
            expect(screen.root.findAllByType('Image' as any)).toHaveLength(0);
            expect(screen.root.findAllByType('Avatar' as any)).toHaveLength(0);
            expect(screen.root.findAllByType('AgentIcon' as any)).toHaveLength(1);
        } finally {
            await screen.unmount();
        }

        const bare = await renderRow({ identityDisplay: 'workspaceIcon', workspaceIcon, isIdentityLoading: false, mobileHiddenIcon: 'providerIcon' });
        await act(async () => {});
        try {
            expect(bare.root.findAllByType('Avatar' as any)).toHaveLength(0);
            expect(bare.root.findAllByType('AgentIcon' as any)).toHaveLength(0);
        } finally {
            await bare.unmount();
        }
    });

    it('also hides a standalone provider icon on a mobile layout', async () => {
        const screen = await renderRow({ identityDisplay: 'agentLogo', workspaceIcon: null, isIdentityLoading: false, mobileHiddenIcon: 'providerIcon' });
        await act(async () => {});
        try {
            expect(screen.root.findAllByType('AgentIcon' as any)).toHaveLength(0);
        } finally {
            await screen.unmount();
        }
    });

    it('keeps the avatar when the row does not use the project icon identity', async () => {
        const screen = await renderRow({ identityDisplay: 'avatar', workspaceIcon: null, isIdentityLoading: false });
        await act(async () => {});

        expect(resolveWorkspaceFaviconMock).not.toHaveBeenCalled();
        expect(screen.root.findAllByType('Image' as any)).toHaveLength(0);
        await screen.unmount();
    });

    it('shows an uploaded icon from the row’s Home and refreshes it after replacement', async () => {
        const previousLabels = storage.getState().sessionOrganizationLabelsByLabelKey;
        const workspaceKey = 'wl_project';
        const firstUri = 'data:image/png;base64,iVBORw0KGgo=';
        const replacementUri = 'data:image/gif;base64,R0lGODlh';
        const keyFor = (serverId: string) => buildSessionOrganizationLabelKey({ serverId, labelKind: 'workspace', scopeKey: workspaceKey });
        const display = (iconUri: string) => ({
            labelKind: 'workspace', scopeKey: workspaceKey, archivedAt: null, createdAt: 1, updatedAt: 1,
            display: { t: 'plain', v: { iconUri } },
        } as const);
        storage.setState({
            sessionOrganizationLabelsByLabelKey: {
                [keyFor('server_a')]: display(firstUri),
                [keyFor('server_b')]: display('data:image/jpeg;base64,/9j/'),
            },
        });
        const screen = await renderRow({
            identityDisplay: 'workspaceIcon',
            workspaceIcon: { ...workspaceIcon, workspaceKey },
            isIdentityLoading: false,
        });
        try {
            const getIconSource = () => screen.root.find((node) => String(node.type) === 'Image').props.source;
            expect(getIconSource()).toEqual({ uri: firstUri });
            await act(async () => {
                storage.setState((state) => ({
                    sessionOrganizationLabelsByLabelKey: {
                        ...state.sessionOrganizationLabelsByLabelKey,
                        [keyFor('server_a')]: display(replacementUri),
                    },
                }));
            });
            expect(getIconSource()).toEqual({ uri: replacementUri });
            expect(resolveWorkspaceFaviconMock).not.toHaveBeenCalled();
        } finally {
            await screen.unmount();
            storage.setState({ sessionOrganizationLabelsByLabelKey: previousLabels });
        }
    });
});
