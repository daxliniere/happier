import * as React from 'react';

import type { MachineDisplayRenderable } from '@/sync/domains/machines/machineDisplayRenderable';
import { resolveSessionWorkspacePresentation } from '@/sync/domains/session/listing/sessionWorkspacePresentation';
import { readSessionProjectAssignments } from '@/sync/domains/session/organization/projectAssignment';
import { resolveServerWorkspaceDisplay } from '@/sync/domains/session/organization/workspaceDisplay';
import { storage, useSetting } from '@/sync/domains/state/storage';
import { readDisplayMachineTargetForSession } from '@/sync/ops/sessionMachineTarget';

import { useUploadedWorkspaceIcon } from './useUploadedWorkspaceIcon';
import { useWorkspaceFavicon } from './useWorkspaceFavicon';

/**
 * The project icon for one session, for places other than a list row (the session header). It follows
 * the session list's "Project icon" choice and resolves exactly as a row does: the uploaded icon, else
 * the chosen path, else the detected favicon. Null whenever a row would not show one.
 */
export function useSessionWorkspaceIconUri(input: Readonly<{
    sessionId: string | null;
    serverId: string | null;
    metadata: Parameters<typeof readDisplayMachineTargetForSession>[0]['metadata'];
    machines: Readonly<Record<string, MachineDisplayRenderable>>;
}>): string | null {
    const identityDisplay = useSetting('sessionListIdentityDisplay');
    const faviconsEnabled = useSetting('workspaceFaviconsEnabled') !== false;
    const groupGitWorktreesByRepository = useSetting('sessionListGroupGitWorktreesV1') !== false;
    // A session moved to another project shows that project's icon, as its list row does.
    const sessionKey = input.sessionId && input.serverId ? `${input.serverId}:${input.sessionId}` : null;
    const appearance = storage((state) => (sessionKey ? state.sessionOrganizationAppearancesBySessionKey?.[sessionKey] : undefined));
    const assignment = React.useMemo(
        () => (appearance && sessionKey ? readSessionProjectAssignments({ [sessionKey]: appearance })[sessionKey] ?? null : null),
        [appearance, sessionKey],
    );
    const assignmentMachineId = assignment?.machineId ?? null;
    const assignmentRootPath = assignment?.rootPath ?? null;
    const wantsProjectIcon = identityDisplay === 'workspaceIcon' && Boolean(input.sessionId);

    const workspace = React.useMemo(() => {
        if (!wantsProjectIcon || !input.sessionId) return null;
        return resolveSessionWorkspacePresentation({
            metadata: input.metadata as Parameters<typeof resolveSessionWorkspacePresentation>[0]['metadata'],
            machines: input.machines,
            target: assignmentMachineId && assignmentRootPath
                ? { machineId: assignmentMachineId, basePath: assignmentRootPath }
                : readDisplayMachineTargetForSession({
                    sessionId: input.sessionId,
                    serverId: input.serverId,
                    metadata: input.metadata,
                }),
            groupGitWorktreesByRepository,
        });
    }, [assignmentMachineId, assignmentRootPath, groupGitWorktreesByRepository, input.machines, input.metadata, input.serverId, input.sessionId, wantsProjectIcon]);

    const workspaceKey = workspace?.workspaceKey ?? null;
    const iconPath = storage((state) => (
        workspaceKey ? resolveServerWorkspaceDisplay(state.sessionOrganizationLabelsByLabelKey, input.serverId, workspaceKey).iconPath : null
    ));
    const uploaded = useUploadedWorkspaceIcon(input.serverId, workspaceKey);
    const favicon = useWorkspaceFavicon({
        enabled: faviconsEnabled && Boolean(workspace) && !uploaded,
        serverId: input.serverId,
        machineId: workspace?.machineId ?? null,
        workspacePath: workspace?.pathKey ?? null,
        relativePath: iconPath,
    });
    if (!wantsProjectIcon) return null;
    return uploaded ?? (faviconsEnabled ? favicon?.uri ?? null : null);
}
