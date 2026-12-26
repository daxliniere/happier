import * as React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderScreen, standardCleanup } from '@/dev/testkit';
import type { DropdownMenuItem } from '@/components/ui/forms/dropdown/DropdownMenu';
import { SessionListViewMenuButton } from './sessionListViewMenu';

vi.mock('@/text', async () => {
    const { installTextModuleMock } = await import('@/dev/testkit/mocks/text');
    return installTextModuleMock({ translate: (key: string) => key })();
});

vi.mock('react-native-unistyles', async () => {
    const { installUnistylesMock } = await import('@/dev/testkit/mocks/unistyles');
    return installUnistylesMock()();
});

vi.mock('@/components/ui/forms/dropdown/DropdownMenu', () => ({
    DropdownMenu: (props: React.Attributes & Record<string, unknown>) => React.createElement('DropdownMenu', props),
}));

afterEach(() => {
    standardCleanup();
});

describe('SessionListViewMenuButton', () => {
    it.each([
        { enabled: false, title: 'sessionsList.showAllProjectSessions', next: true },
        { enabled: true, title: 'sessionsList.hideAllProjectSessions', next: false },
    ])('toggles all project sessions from the filters (enabled: $enabled)', async ({ enabled, title, next }) => {
        const onShowAllProjectSessionsChange = vi.fn();
        const onHideInactiveSessionsChange = vi.fn();
        const screen = await renderScreen(
            <SessionListViewMenuButton
                folderViewMode="off"
                onFolderViewModeChange={vi.fn()}
                orderingMode="custom"
                onOrderingModeChange={vi.fn()}
                folderSortMode="foldersFirst"
                onFolderSortModeChange={vi.fn()}
                hideInactiveSessions={false}
                onHideInactiveSessionsChange={onHideInactiveSessionsChange}
                showAllProjectSessions={enabled}
                onShowAllProjectSessionsChange={onShowAllProjectSessionsChange}
            />,
        );
        const menu = screen.root.findByType('DropdownMenu' as never);
        const item = (menu.props.items as DropdownMenuItem[]).find((entry) => entry.testID === 'session-list-all-project-sessions-toggle');

        expect(item).toMatchObject({ title, category: 'sessionsList.filters' });
        await act(async () => menu.props.onSelect(item!.id));
        expect(onShowAllProjectSessionsChange).toHaveBeenCalledExactlyOnceWith(next);
        expect(onHideInactiveSessionsChange).not.toHaveBeenCalled();
    });
});
