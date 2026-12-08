import * as React from 'react';

import { useProjectIconUris, type ProjectIconSource } from '@/components/sessions/shell/useProjectIconUris';
import { getActiveServerSnapshot } from '@/sync/domains/server/serverRuntime';
import { resolveSessionWorkspacePresentation } from '@/sync/domains/session/listing/sessionWorkspacePresentation';
import { resolveServerWorkspaceDisplay } from '@/sync/domains/session/organization/workspaceDisplay';
import { storage } from '@/sync/domains/state/storage';

/**
 * Icons for working directories, keyed by absolute path. A project is one folder on one machine, so a
 * directory shows the icon of the project that uses it.
 */
export function useDirectoryProjectIconUris(input: Readonly<{
    serverId?: string | null;
    machineId: string | null;
    machineHomeDir: string;
    absolutePaths: readonly string[];
}>): Readonly<Record<string, string>> {
    const { machineId, machineHomeDir, absolutePaths } = input;
    // The picker treats a missing server as the active one.
    const serverId = input.serverId || getActiveServerSnapshot().serverId;
    const labels = storage((state) => state.sessionOrganizationLabelsByLabelKey);
    const machines = storage((state) => state.machines);
    const sources = React.useMemo<readonly ProjectIconSource[]>(() => {
        if (!machineId) return [];
        return absolutePaths.map((path) => {
            const workspace = resolveSessionWorkspacePresentation({
                metadata: { homeDir: machineHomeDir },
                machines: machines ?? {},
                target: { machineId, basePath: path },
            });
            const display = resolveServerWorkspaceDisplay(labels, serverId, workspace.workspaceKey);
            return {
                id: path,
                serverId,
                machineId: workspace.machineId ?? machineId,
                rootPath: workspace.pathKey,
                iconPath: display.iconPath,
                iconUri: display.iconUri,
            };
        });
    }, [absolutePaths, labels, machineHomeDir, machineId, machines, serverId]);
    return useProjectIconUris(sources);
}
