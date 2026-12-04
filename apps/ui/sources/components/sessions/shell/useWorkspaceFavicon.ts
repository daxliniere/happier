import * as React from 'react';

import { resolveWorkspaceFavicon, subscribeToWorkspaceFaviconRefresh, type WorkspaceFaviconResult } from '@/sync/ops/workspaceFavicon';

export function useWorkspaceFavicon(params: Readonly<{
    enabled: boolean;
    serverId?: string | null;
    machineId?: string | null;
    workspacePath?: string | null;
    relativePath?: string | null;
}>): Extract<WorkspaceFaviconResult, { status: 'found' }> | null {
    const [favicon, setFavicon] = React.useState<Extract<WorkspaceFaviconResult, { status: 'found' }> | null>(null);
    const serverId = params.serverId ?? null;
    const machineId = params.machineId ?? null;
    const workspacePath = params.workspacePath ?? null;
    const relativePath = params.relativePath ?? undefined;
    const workspaceIdentityRef = React.useRef<string | null>(null);

    React.useEffect(() => {
        let cancelled = false;
        if (!params.enabled || !machineId || !workspacePath) {
            workspaceIdentityRef.current = null;
            setFavicon(null);
            return () => {
                cancelled = true;
            };
        }

        const workspaceIdentity = [serverId ?? '', machineId, workspacePath].join('\0');
        if (workspaceIdentityRef.current !== workspaceIdentity) setFavicon(null);
        workspaceIdentityRef.current = workspaceIdentity;
        const input = {
            enabled: params.enabled,
            serverId,
            machineId,
            workspacePath,
            relativePath,
        };
        let latest: Promise<WorkspaceFaviconResult>;
        const readResult = (request: Promise<WorkspaceFaviconResult>) => {
            latest = request;
            void request.then((result) => {
                if (!cancelled && latest === request) setFavicon(result.status === 'found' ? result : null);
            }, () => {
                if (!cancelled && latest === request) setFavicon(null);
            });
        };
        const unsubscribe = subscribeToWorkspaceFaviconRefresh(input, readResult);
        readResult(resolveWorkspaceFavicon(input));

        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, [params.enabled, serverId, machineId, workspacePath, relativePath]);

    return favicon;
}
