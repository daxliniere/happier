import { describe, expect, it, vi } from 'vitest';

import type { SessionListViewItem } from './sessionListViewData';
import { deleteWorkspaceIfEmpty, sessionListViewDataHasWorkspaceSessions } from './sessionWorkspaceDeletion';

const header = {
    type: 'header',
    headerKind: 'project',
    title: '~/repo',
    groupKey: 'project-group',
    workspaceKey: 'workspace-1',
    serverId: 'server_a',
} as Extract<SessionListViewItem, { type: 'header' }>;

function sessionRow(groupKey: string): Extract<SessionListViewItem, { type: 'session' }> {
    return {
        type: 'session',
        session: { id: `session-${groupKey}` } as any,
        groupKey,
    } as Extract<SessionListViewItem, { type: 'session' }>;
}

function createActionHarness(items: SessionListViewItem[]) {
    return {
        items,
        header,
        workspaceRef: null,
        alertProjectNotEmpty: vi.fn(),
        confirmDelete: vi.fn(async () => true),
        deleteOrganization: vi.fn(async () => true),
        refreshSessions: vi.fn(async () => undefined),
    };
}

describe('sessionListViewDataHasWorkspaceSessions', () => {
    it('counts sessions in the project group even when presentation filtering hides them downstream', () => {
        expect(sessionListViewDataHasWorkspaceSessions([
            header,
            sessionRow('project-group'),
        ], header)).toBe(true);
    });

    it('does not count sessions from another project group', () => {
        expect(sessionListViewDataHasWorkspaceSessions([
            header,
            sessionRow('other-project-group'),
        ], header)).toBe(false);
    });
});

describe('deleteWorkspaceIfEmpty', () => {
    it('shows the empty-project guard and performs no destructive work when the canonical project data has sessions', async () => {
        const harness = createActionHarness([header, sessionRow('project-group')]);

        await expect(deleteWorkspaceIfEmpty(harness)).resolves.toBe('not-empty');
        expect(harness.alertProjectNotEmpty).toHaveBeenCalledTimes(1);
        expect(harness.confirmDelete).not.toHaveBeenCalled();
        expect(harness.deleteOrganization).not.toHaveBeenCalled();
        expect(harness.refreshSessions).not.toHaveBeenCalled();
    });

    it('deletes organization state and refreshes an empty workspace after confirmation', async () => {
        const harness = createActionHarness([header]);

        await expect(deleteWorkspaceIfEmpty(harness)).resolves.toBe('deleted');
        expect(harness.confirmDelete).toHaveBeenCalledTimes(1);
        expect(harness.deleteOrganization).toHaveBeenCalledWith({
            workspaceKey: 'workspace-1',
            serverId: 'server_a',
            workspaceRef: null,
        });
        expect(harness.refreshSessions).toHaveBeenCalledTimes(1);
    });

    it('does not delete when confirmation is declined', async () => {
        const harness = createActionHarness([header]);
        harness.confirmDelete.mockResolvedValue(false);

        await expect(deleteWorkspaceIfEmpty(harness)).resolves.toBe('cancelled');
        expect(harness.deleteOrganization).not.toHaveBeenCalled();
        expect(harness.refreshSessions).not.toHaveBeenCalled();
    });
});
