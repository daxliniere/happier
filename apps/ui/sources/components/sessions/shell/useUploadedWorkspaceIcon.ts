import { storage } from '@/sync/domains/state/storageStore';
import { resolveServerWorkspaceDisplay } from '@/sync/domains/session/organization/workspaceDisplay';

export function useUploadedWorkspaceIcon(serverId?: string | null, workspaceKey?: string | null): string | null {
    return storage((state) => {
        if (!workspaceKey) return null;
        const display = resolveServerWorkspaceDisplay(state.sessionOrganizationLabelsByLabelKey, serverId, workspaceKey);
        // An older client can set an explicit path while preserving the unknown upload field.
        return display.iconPath ? null : display.iconUri;
    });
}
