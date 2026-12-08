import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderScreen, standardCleanup } from '@/dev/testkit';
import type { SessionListViewItem } from '@/sync/domains/state/storage';
import type { SessionAppearanceColor } from '@/sync/domains/session/organization/appearanceColor';
import type { CustomModalShowConfig } from '@/modal/types';
import type { WorkspaceIconDialog } from './WorkspaceIconDialog';
import type { AttachmentFilePickerProps } from '@/components/sessions/attachments/AttachmentFilePicker.types';

import { installSessionShellCommonModuleMocks } from './sessionShellTestHelpers';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const modalShowMock = vi.hoisted(() => vi.fn((_config: unknown) => 'modal-id'));

installSessionShellCommonModuleMocks({
    reactNative: async () => {
        const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
        return createReactNativeWebMock({ Platform: { OS: 'ios' } });
    },
    text: async () => {
        const { createTextModuleMock } = await import('@/dev/testkit/mocks/text');
        return createTextModuleMock({ translate: (key: string) => key });
    },
    modal: async () => {
        const { createModalModuleMock } = await import('@/dev/testkit/mocks/modal');
        return createModalModuleMock({ spies: { show: modalShowMock } }).module;
    },
});
vi.mock('@/components/ui/forms/dropdown/DropdownMenu', () => ({
    DropdownMenu: (props: any) => React.createElement('DropdownMenu', props),
}));
vi.mock('react-native-gesture-handler', () => ({
    GestureDetector: (props: any) => React.createElement('GestureDetector', props, props.children),
}));
vi.mock('expo-image', () => ({ Image: 'Image' }));
vi.mock('./useWorkspaceFavicon', () => ({ useWorkspaceFavicon: () => null }));
vi.mock('./useUploadedWorkspaceIcon', () => ({ useUploadedWorkspaceIcon: () => null }));
vi.mock('@/components/sessions/attachments/AttachmentFilePicker', () => ({
    AttachmentFilePicker: (props: AttachmentFilePickerProps) => React.createElement('AttachmentFilePicker', props),
}));
const resolveWorkspaceFaviconMock = vi.hoisted(() => vi.fn());
vi.mock('@/sync/ops/workspaceFavicon', () => ({ resolveWorkspaceFavicon: resolveWorkspaceFaviconMock }));

type ProjectHeaderItem = Extract<SessionListViewItem, { type: 'header' }>;

function createProjectHeader(appearanceColor: SessionAppearanceColor | null, overrides: Partial<ProjectHeaderItem> = {}): ProjectHeaderItem {
    return {
        type: 'header',
        title: '~/code/happier',
        headerKind: 'project',
        groupKey: 'project:ws1',
        workspaceKey: 'ws1',
        serverId: 'server_a',
        appearanceColor,
        ...overrides,
    } as ProjectHeaderItem;
}

async function renderHeader(item: ProjectHeaderItem, onSetWorkspaceColor = vi.fn(), onSetWorkspaceIcon = vi.fn()) {
    const { ProjectGroupHeader } = await import('./ProjectGroupHeader');
    const screen = await renderScreen(
        <ProjectGroupHeader
            item={item}
            hasMultipleMachines={false}
            onRenameWorkspace={vi.fn()}
            onResetWorkspaceName={vi.fn()}
            onCreateSession={vi.fn()}
            onSetWorkspaceColor={onSetWorkspaceColor}
            onSetWorkspaceIcon={onSetWorkspaceIcon}
            collapsed={false}
            onToggleCollapse={vi.fn()}
            headerTestId="project-header"
        />,
    );
    return { screen, onSetWorkspaceColor, onSetWorkspaceIcon };
}

function findWorkspaceMenu(screen: Awaited<ReturnType<typeof renderHeader>>['screen']) {
    return screen.root.find((node) => String(node.type) === 'DropdownMenu');
}

async function pressAction(screen: Awaited<ReturnType<typeof renderScreen>>, testID: string) {
    await act(async () => screen.pressByTestId(testID));
}

function readIconDialog() {
    const config = modalShowMock.mock.lastCall?.[0] as CustomModalShowConfig<typeof WorkspaceIconDialog> | undefined;
    if (!config?.props) throw new Error('Expected the project icon dialog');
    return { Component: config.component, props: config.props };
}

describe('ProjectGroupHeader colour', () => {
    afterEach(() => {
        standardCleanup();
    });

    it('marks a coloured project with a dot and leaves an uncoloured one plain', async () => {
        const colored = await renderHeader(createProjectHeader({ kind: 'accent', key: 'purple' }));
        expect(colored.screen.findByTestId('session-workspace-color:ws1')).not.toBeNull();
        await colored.screen.unmount();

        const plain = await renderHeader(createProjectHeader(null));
        expect(plain.screen.findByTestId('session-workspace-color:ws1')).toBeNull();
        await plain.screen.unmount();
    });

    it('sets and removes the project colour from the header menu for that project and server', async () => {
        const { screen, onSetWorkspaceColor } = await renderHeader(createProjectHeader({ kind: 'accent', key: 'blue' }));
        const menu = findWorkspaceMenu(screen);
        const colorItem = (menu.props.items as any[]).find((item) => item.submenu?.items.some((entry: any) => entry.swatch));
        expect(colorItem).toBeDefined();
        const submenu = colorItem.submenu.items as any[];
        const swatches = submenu.filter((entry) => entry.swatch && !entry.swatch.empty);
        expect(swatches).toHaveLength(7);
        expect(swatches.filter((entry) => entry.swatch.checked)).toHaveLength(1);

        const purple = swatches[swatches.length - 1];
        const remove = submenu.find((entry) => entry.id === `${colorItem.id}:remove`);
        await act(async () => {
            await menu.props.onSelect(purple.id);
            await menu.props.onSelect(remove.id);
        });

        expect(onSetWorkspaceColor.mock.calls).toEqual([
            ['ws1', { kind: 'accent', key: 'purple' }, { serverId: 'server_a' }],
            ['ws1', null, { serverId: 'server_a' }],
        ]);
        await screen.unmount();
    });

    it('sets and removes the project icon from the header menu', async () => {
        resolveWorkspaceFaviconMock.mockReset();
        resolveWorkspaceFaviconMock.mockResolvedValue({ status: 'found', uri: 'data:image/svg+xml;base64,aWNvbg==', relativePath: 'assets/icon.svg' });
        const scoped = {
            workspaceScopeHint: { serverId: 'server_a', machineId: 'machine_a', rootPath: '/repo' },
        } satisfies Partial<ProjectHeaderItem>;
        const { screen, onSetWorkspaceIcon } = await renderHeader(createProjectHeader(null, scoped));
        const menu = findWorkspaceMenu(screen);
        expect((menu.props.items as any[]).some((item) => item.id === 'set-icon')).toBe(true);

        await act(async () => {
            await menu.props.onSelect('set-icon');
        });

        const { Component, props } = readIconDialog();
        const dialog = await renderScreen(<Component {...props} initialPath="assets/icon.svg" onClose={vi.fn()} />);
        await pressAction(dialog, 'project-icon-save');
        expect(resolveWorkspaceFaviconMock).toHaveBeenCalledWith(expect.objectContaining({
            serverId: 'server_a',
            machineId: 'machine_a',
            workspacePath: '/repo',
            relativePath: 'assets/icon.svg',
        }));
        expect(onSetWorkspaceIcon).toHaveBeenCalledWith('ws1', { iconPath: 'assets/icon.svg', iconUri: null }, { serverId: 'server_a' });
        await dialog.unmount();
        await screen.unmount();

        const removal = await renderHeader(createProjectHeader(null, { ...scoped, workspaceIconPath: 'assets/icon.svg' }));
        const removalMenu = findWorkspaceMenu(removal.screen);
        // Removal lives in the icon dialog's Clear button, not in the menu.
        expect((removalMenu.props.items as any[]).some((item) => item.id === 'reset-icon')).toBe(false);
        await act(async () => {
            await removalMenu.props.onSelect('set-icon');
        });
        const clearDialogModal = readIconDialog();
        const clearDialog = await renderScreen(<clearDialogModal.Component {...clearDialogModal.props} onClose={vi.fn()} />);
        await pressAction(clearDialog, 'project-icon-clear');
        await clearDialog.unmount();
        expect(removal.onSetWorkspaceIcon).toHaveBeenCalledWith('ws1', { iconPath: null, iconUri: null }, { serverId: 'server_a' });
        await removal.screen.unmount();
    });

    it('does not save a slow icon lookup after the dialog is closed', async () => {
        let finishLookup!: (value: unknown) => void;
        resolveWorkspaceFaviconMock.mockReset();
        resolveWorkspaceFaviconMock.mockReturnValue(new Promise((resolve) => { finishLookup = resolve; }));
        const { screen, onSetWorkspaceIcon } = await renderHeader(createProjectHeader(null, {
            workspaceScopeHint: { serverId: 'server_a', machineId: 'machine_a', rootPath: '/repo' },
            workspaceIconPath: 'assets/old.svg',
        } as Partial<ProjectHeaderItem>));
        const menu = findWorkspaceMenu(screen);

        await act(async () => {
            await menu.props.onSelect('set-icon');
        });
        const { Component, props } = readIconDialog();
        const dialog = await renderScreen(<Component {...props} onClose={vi.fn()} />);
        await pressAction(dialog, 'project-icon-save');
        await dialog.unmount();
        await act(async () => {
            await menu.props.onSelect('set-icon');
        });
        const clearModal = readIconDialog();
        const clearDialog = await renderScreen(<clearModal.Component {...clearModal.props} onClose={vi.fn()} />);
        await pressAction(clearDialog, 'project-icon-clear');
        await clearDialog.unmount();
        await act(async () => {
            finishLookup({ status: 'found', uri: 'data:image/svg+xml;base64,aWNvbg==', relativePath: 'assets/icon.svg' });
        });

        expect(onSetWorkspaceIcon.mock.calls).toEqual([['ws1', { iconPath: null, iconUri: null }, { serverId: 'server_a' }]]);
        await screen.unmount();
    });

    it('saves a picked file in place of the existing upload and clears it from the dialog', async () => {
        const { WorkspaceIconDialog } = await import('./WorkspaceIconDialog');
        const onSave = vi.fn(async () => {});
        const onClose = vi.fn();
        const props = {
            initialPath: null,
            initialUpload: 'data:image/png;base64,iVBORw0KGgo=',
            workspace: { serverId: 'server_a', machineId: 'machine_a', workspacePath: '/repo' },
            onSave,
            onClose,
        };
        const dialog = await renderScreen(<WorkspaceIconDialog {...props} />);
        const picker = dialog.root.find((node) => String(node.type) === 'AttachmentFilePicker');
        await act(async () => {
            await picker.props.onAttachmentsPicked([
                { kind: 'memory', name: 'new.gif', bytes: new TextEncoder().encode('GIF89a') },
            ]);
        });
        expect(dialog.findByTestId('project-icon-save')?.props.disabled).toBe(true);
        await pressAction(dialog, 'project-icon-save');
        expect(onSave).not.toHaveBeenCalled();
        const preview = dialog.root.find((node) => String(node.type) === 'Image');
        await act(async () => preview.props.onLoad());
        await pressAction(dialog, 'project-icon-save');
        expect(onSave).toHaveBeenCalledWith({ iconPath: null, iconUri: 'data:image/gif;base64,R0lGODlh' });
        expect(onClose).toHaveBeenCalledOnce();
        await dialog.unmount();

        const reopened = await renderScreen(<WorkspaceIconDialog {...props} />);
        await pressAction(reopened, 'project-icon-clear');
        expect(onSave).toHaveBeenLastCalledWith({ iconPath: null, iconUri: null });
        await reopened.unmount();
    });

    it('drops an unsaved selection when the user cancels', async () => {
        const { WorkspaceIconDialog } = await import('./WorkspaceIconDialog');
        const onSave = vi.fn(async () => {});
        const onClose = vi.fn();
        const dialog = await renderScreen(<WorkspaceIconDialog
            initialPath={null}
            initialUpload={null}
            workspace={{ machineId: 'machine_a', workspacePath: '/repo' }}
            onSave={onSave}
            onClose={onClose}
        />);
        const picker = dialog.root.find((node) => String(node.type) === 'AttachmentFilePicker');
        await act(async () => {
            await picker.props.onAttachmentsPicked([
                { kind: 'memory', name: 'new.gif', bytes: new TextEncoder().encode('GIF89a') },
            ]);
        });
        await pressAction(dialog, 'project-icon-cancel');
        expect(onClose).toHaveBeenCalledOnce();
        expect(onSave).not.toHaveBeenCalled();
        await dialog.unmount();
    });
});
