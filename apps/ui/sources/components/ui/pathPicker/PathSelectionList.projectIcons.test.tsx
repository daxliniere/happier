import * as React from 'react';
import { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import { renderScreen } from '@/dev/testkit';
import { resolveSessionWorkspacePresentation } from '@/sync/domains/session/listing/sessionWorkspacePresentation';
import { buildSessionOrganizationLabelKey } from '@/sync/domains/session/organization/keys';
import { storage } from '@/sync/domains/state/storage';

import { PathSelectionList } from './PathSelectionList';

const resolveWorkspaceFaviconMock = vi.hoisted(() => vi.fn(async (_input?: any): Promise<any> => ({ status: 'missing' })));
vi.mock('expo-image', () => ({ Image: 'Image' }));
vi.mock('@/sync/ops/workspaceFavicon', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/sync/ops/workspaceFavicon')>(),
    resolveWorkspaceFavicon: resolveWorkspaceFaviconMock,
}));
vi.mock('react-native', async () => {
    const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
    return createReactNativeWebMock();
});

const UPLOADED = 'data:image/png;base64,iVBORw0KGgo=';
const DETECTED = 'data:image/svg+xml;base64,aWNvbg==';

describe('PathSelectionList project icons', () => {
    it('shows the icon of the project using each directory, and no slot for one without', async () => {
        const { workspaceKey } = resolveSessionWorkspacePresentation({
            metadata: { homeDir: '/home/me' },
            machines: {},
            target: { machineId: 'm', basePath: '/uploaded' },
        });
        storage.setState({
            sessionOrganizationLabelsByLabelKey: {
                [buildSessionOrganizationLabelKey({ serverId: 's', labelKind: 'workspace', scopeKey: workspaceKey })]: {
                    archivedAt: null,
                    display: { t: 'plain', v: { iconUri: UPLOADED } },
                } as any,
            },
        });
        resolveWorkspaceFaviconMock.mockImplementation(async ({ workspacePath }: { workspacePath: string }) => (
            workspacePath === '/detected'
                ? { status: 'found', uri: DETECTED, relativePath: 'favicon.svg' }
                : { status: 'missing' }
        ));
        const screen = await renderScreen(<PathSelectionList
            initialValue=""
            initialSuggestionMode="history"
            favorites={[{ path: '/uploaded' }]}
            recents={[{ path: '/detected', lastUsedAt: 2 }, { path: '/none', lastUsedAt: 1 }]}
            machineHomeDir="/home/me"
            machineId="m"
            serverId="s"
            onCommit={() => {}}
            onRequestClose={() => {}}
        />);
        await act(async () => {});
        try {
            const icons = screen.root.findAll((node) => String(node.props?.testID ?? '').startsWith('path-project-icon:') && String(node.type) === 'Image');
            expect(Object.fromEntries(icons.map((icon) => [icon.props.testID, icon.props.source.uri]))).toEqual({
                'path-project-icon:favorite:/uploaded': UPLOADED,
                'path-project-icon:recent:/detected': DETECTED,
            });
        } finally {
            await screen.unmount();
        }
    });
});
