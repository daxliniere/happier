import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { invokeTestInstanceHandler, renderHook, renderScreen } from '@/dev/testkit';
import { Modal } from '@/modal';
import { SessionProjectMoveSheet } from './SessionProjectMoveSheet';
import { useSessionProjectMoveSheet } from './useSessionProjectMoveSheet';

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
});
