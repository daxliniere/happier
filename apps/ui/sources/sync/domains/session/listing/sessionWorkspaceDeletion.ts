import type { SessionFolderWorkspaceRefV1 } from '../folders';
import type { SessionListViewItem } from './sessionListViewData';

export function sessionListViewDataHasWorkspaceSessions(
    items: ReadonlyArray<SessionListViewItem> | null | undefined,
    header: Extract<SessionListViewItem, { type: 'header' }>,
): boolean {
    const groupKey = typeof header.groupKey === 'string' ? header.groupKey.trim() : '';
    if (!groupKey) return false;
    return (items ?? []).some((item) => item.type === 'session' && item.groupKey === groupKey);
}

export type DeleteWorkspaceIfEmptyResult = 'not-empty' | 'cancelled' | 'unavailable' | 'deleted';

export async function deleteWorkspaceIfEmpty(params: Readonly<{
    items: ReadonlyArray<SessionListViewItem> | null | undefined;
    header: Extract<SessionListViewItem, { type: 'header' }>;
    workspaceRef: SessionFolderWorkspaceRefV1 | null;
    alertProjectNotEmpty: () => Promise<void> | void;
    confirmDelete: () => Promise<boolean>;
    deleteOrganization: (input: Readonly<{
        workspaceKey: string;
        serverId: string | null;
        workspaceRef: SessionFolderWorkspaceRefV1 | null;
    }>) => Promise<boolean>;
    refreshSessions: () => Promise<void> | void;
}>): Promise<DeleteWorkspaceIfEmptyResult> {
    const workspaceKey = typeof params.header.workspaceKey === 'string' ? params.header.workspaceKey.trim() : '';
    if (!workspaceKey) return 'unavailable';
    if (sessionListViewDataHasWorkspaceSessions(params.items, params.header)) {
        await params.alertProjectNotEmpty();
        return 'not-empty';
    }
    if (!await params.confirmDelete()) return 'cancelled';
    const deleted = await params.deleteOrganization({
        workspaceKey,
        serverId: params.header.workspaceScopeHint?.serverId ?? params.header.serverId ?? null,
        workspaceRef: params.workspaceRef,
    });
    if (!deleted) return 'unavailable';
    await params.refreshSessions();
    return 'deleted';
}
