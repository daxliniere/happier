import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderScreen, standardCleanup } from '@/dev/testkit';
import type { SessionListViewItem } from '@/sync/domains/state/storage';

import { installSessionShellCommonModuleMocks } from './sessionShellTestHelpers';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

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
        return createModalModuleMock().module;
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

type ProjectHeaderItem = Extract<SessionListViewItem, { type: 'header' }>;

function createProjectHeader(): ProjectHeaderItem {
    return {
        type: 'header',
        title: '~/code/happier',
        headerKind: 'project',
        groupKey: 'project-group',
        workspaceKey: 'workspace-1',
        serverId: 'server_a',
    } as ProjectHeaderItem;
}

describe('ProjectGroupHeader delete workspace action', () => {
    afterEach(() => {
        standardCleanup();
    });

    it.each(['active', 'inactive'] as const)('shows history import only after finding readable history in %s', async (section) => {
        const { ProjectGroupHeader } = await import('./ProjectGroupHeader');
        const item = { ...createProjectHeader(), section };
        const onImportHistory = vi.fn();
        const hasHistory = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        const screen = await renderScreen(
            <ProjectGroupHeader item={item} hasMultipleMachines={false}
                onRenameWorkspace={vi.fn()} onResetWorkspaceName={vi.fn()} onCreateSession={vi.fn()}
                hasHistory={hasHistory} onImportHistory={onImportHistory}
                collapsed onToggleCollapse={vi.fn()} headerTestId="project-header" />,
        );
        const menu = () => screen.root.find((node) => String(node.type) === 'DropdownMenu').props;
        const visible = () => menu().items.some((entry: { id: string }) => entry.id === 'import-history');
        expect(hasHistory).not.toHaveBeenCalled();
        await act(async () => { menu().onOpenChange(true); });
        expect(visible()).toBe(false);
        await act(async () => { menu().onOpenChange(false); });
        await act(async () => { menu().onOpenChange(true); });
        expect(visible()).toBe(true);
        await act(async () => { await menu().onSelect('import-history'); });
        expect(onImportHistory).toHaveBeenCalledWith(item);
        await screen.unmount();
    });

    it('exposes Delete workspace in the workspace menu and forwards the header', async () => {
        const { ProjectGroupHeader } = await import('./ProjectGroupHeader');
        const item = createProjectHeader();
        const onDeleteWorkspace = vi.fn();
        const screen = await renderScreen(
            <ProjectGroupHeader
                item={item}
                hasMultipleMachines={false}
                onRenameWorkspace={vi.fn()}
                onResetWorkspaceName={vi.fn()}
                onCreateSession={vi.fn()}
                onDeleteWorkspace={onDeleteWorkspace}
                collapsed={false}
                onToggleCollapse={vi.fn()}
                headerTestId="project-header"
            />,
        );

        const menu = screen.root.find((node) => String(node.type) === 'DropdownMenu');
        const deleteItem = (menu.props.items as any[]).find((entry) => entry.id === 'delete-workspace');
        expect(deleteItem?.title).toBe('sessionsList.deleteWorkspace');

        await act(async () => {
            await menu.props.onSelect(deleteItem.id);
        });
        expect(onDeleteWorkspace).toHaveBeenCalledWith(item);
        await screen.unmount();
    });
});
