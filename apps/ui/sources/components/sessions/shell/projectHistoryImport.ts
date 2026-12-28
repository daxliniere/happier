import { resolveProjectGroupKey } from '@/sync/domains/session/listing/sessionListOrderingStateV1';
import type { SessionListViewItem } from '@/sync/domains/session/listing/sessionListViewData';
import { resolveSessionWorkspacePresentation } from '@/sync/domains/session/listing/sessionWorkspacePresentation';
import { getSessionStorageKind } from '@/sync/domains/session/sessionStorageKind';

type Header = Extract<SessionListViewItem, { type: 'header' }>;
export type HistoryTarget = Readonly<{ serverId: string; machineId: string; sessionId: string; path: string }>;

// Use the uncollapsed project membership, not the rows visible in one section or a text search.
export function listProjectHistoryTargets(items: readonly SessionListViewItem[] | null, header: Header, groupGitWorktreesByRepository = true): HistoryTarget[] {
    const serverId = header.workspaceScopeHint?.serverId ?? header.serverId;
    if (!serverId || !header.groupKey || header.headerKind !== 'project') return [];
    const targets = new Map<string, HistoryTarget>();
    for (const row of items ?? []) {
        if (row.type !== 'session' || row.serverId !== serverId) continue;
        const session = row.session;
        const machineId = session.metadata?.machineId;
        const path = session.metadata?.path;
        if (!machineId || !path || session.owner || session.archivedAt != null || session.metadata?.hiddenSystemSession ||
            getSessionStorageKind(session) !== 'direct' ||
            (header.workspaceScopeHint && machineId !== header.workspaceScopeHint.machineId)) continue;
        // Date sections have no project group key. Their workspace already reflects
        // the list owner's machine targeting and project assignments.
        const workspace = row.workspace;
        if (header.workspaceScopeHint && workspace?.t === 'workspaceScope') {
            if (workspace.serverId !== serverId || workspace.machineId !== machineId) continue;
            const project = resolveSessionWorkspacePresentation({
                metadata: session.metadata, machines: {}, groupGitWorktreesByRepository,
                target: { machineId, basePath: workspace.rootPath },
            });
            if (project.pathKey !== header.workspaceScopeHint.rootPath) continue;
        } else if (resolveProjectGroupKey(row.homeGroupKey ?? row.groupKey) !== header.groupKey) continue;
        targets.set(session.id, { serverId, machineId, path, sessionId: session.id });
    }
    return [...targets.values()];
}

export async function importProjectHistory(
    currentTargets: () => HistoryTarget[],
    confirm: (count: number) => Promise<boolean>,
    run: (target: HistoryTarget) => Promise<boolean>,
) {
    const targets = currentTargets();
    if (!targets.length || !await confirm(targets.length)) return null;
    const result = { succeeded: 0, failed: 0, skipped: 0 };
    // Never extend the confirmed set. A row may move or convert while a previous history is being copied.
    for (const target of targets) {
        if (!currentTargets().some(t => t.sessionId === target.sessionId && t.serverId === target.serverId &&
            t.machineId === target.machineId && t.path === target.path)) {
            result.skipped++;
            continue;
        }
        try {
            if (await run(target)) result.succeeded++;
            else result.skipped++;
        } catch {
            result.failed++;
        }
    }
    return result;
}
