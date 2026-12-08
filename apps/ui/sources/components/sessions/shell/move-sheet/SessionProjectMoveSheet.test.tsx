import * as React from 'react';
import { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { invokeTestInstanceHandler, renderHook, renderScreen } from '@/dev/testkit';
import { Modal } from '@/modal';
import { SessionProjectMoveSheet } from './SessionProjectMoveSheet';
import { useSessionProjectMoveSheet } from './useSessionProjectMoveSheet';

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

describe('SessionProjectMoveSheet', () => {
    it('shows the current project by name in the dialog header, outside the searchable destinations', async () => {
        const show = vi.spyOn(Modal, 'show').mockReturnValue('project-move-modal');
        try {
            const hook = await renderHook(() => useSessionProjectMoveSheet());
            void hook.getCurrent().openProjectMoveSheet({
                canRestore: true,
                currentProjectPath: '/planning',
                targets: [
                    { id: 'destination', title: 'MAXICAM', subtitle: '/target', machineId: 'm', rootPath: '/target', disabled: false },
                    { id: 'current', title: 'Planning', subtitle: '/planning', machineId: 'm', rootPath: '/planning', disabled: true },
                ],
            });
            expect(show).toHaveBeenCalledWith(expect.objectContaining({
                chrome: expect.objectContaining({ subtitle: 'Current project: Planning' }),
            }));
        } finally {
            show.mockRestore();
        }
    });

    it('selects a destination, ignores the current project, and offers restoration separately from cancellation', async () => {
        const onSelect = vi.fn();
        const onCancel = vi.fn();
        const screen = await renderScreen(<SessionProjectMoveSheet canRestore targets={[
            { id: 'current', title: 'Current', subtitle: '/current', machineId: 'm', rootPath: '/current', disabled: true },
            { id: 'destination', title: 'MAXICAM', subtitle: '/target', machineId: 'm', rootPath: '/target', disabled: false },
        ]} onSelect={onSelect} onCancel={onCancel} />);
        invokeTestInstanceHandler(screen.findByTestId('session-project-move-sheet:projects:option:current'), 'onPress');
        expect(onSelect).not.toHaveBeenCalled();
        invokeTestInstanceHandler(screen.findByTestId('session-project-move-sheet:projects:option:destination'), 'onPress');
        expect(onSelect).toHaveBeenLastCalledWith({ machineId: 'm', rootPath: '/target' });
        invokeTestInstanceHandler(screen.findByTestId('session-project-move-sheet:projects:option:automatic'), 'onPress');
        expect(onSelect).toHaveBeenLastCalledWith(null);
        expect(onCancel).not.toHaveBeenCalled();
    });

    it('shows each project’s icon, uploaded or detected, and leaves no slot for a project without one', async () => {
        resolveWorkspaceFaviconMock.mockImplementation(async ({ workspacePath }: { workspacePath: string }) => (
            workspacePath === '/detected'
                ? { status: 'found', uri: 'data:image/svg+xml;base64,aWNvbg==', relativePath: 'favicon.svg' }
                : { status: 'missing' }
        ));
        const screen = await renderScreen(<SessionProjectMoveSheet canRestore={false} targets={[
            { id: 'uploaded', title: 'Uploaded', subtitle: '/uploaded', machineId: 'm', rootPath: '/uploaded', disabled: false, serverId: 's', iconUri: 'data:image/png;base64,iVBORw0KGgo=' },
            { id: 'detected', title: 'Detected', subtitle: '/detected', machineId: 'm', rootPath: '/detected', disabled: false, serverId: 's' },
            { id: 'bare', title: 'Bare', subtitle: '/bare', machineId: 'm', rootPath: '/bare', disabled: false, serverId: 's' },
        ]} onSelect={vi.fn()} onCancel={vi.fn()} />);
        await act(async () => {});
        try {
            const icons = screen.root.findAll((node) => String(node.props?.testID ?? '').startsWith('project-move-icon:') && String(node.type) === 'Image');
            expect(icons.map((icon) => icon.props.testID).sort()).toEqual(['project-move-icon:detected', 'project-move-icon:uploaded']);
            expect(icons.find((icon) => icon.props.testID === 'project-move-icon:uploaded')!.props.source).toEqual({ uri: 'data:image/png;base64,iVBORw0KGgo=' });
        } finally {
            await screen.unmount();
        }
    });
});
