import {
    WorkspaceFaviconResolveRequestV1Schema,
    WorkspaceFaviconResolveResponseV1Schema,
    type WorkspaceFaviconResolveRequestV1,
} from '@happier-dev/protocol';
import { RPC_METHODS } from '@happier-dev/protocol/rpc';

import { machineRpcWithServerScope } from '@/sync/runtime/orchestration/serverScopedRpc/serverScopedMachineRpc';

export type WorkspaceFaviconResult =
    | Readonly<{ status: 'disabled' }>
    | Readonly<{ status: 'missing' }>
    | Readonly<{ status: 'found'; uri: string; relativePath: string }>;

export type ResolveWorkspaceFaviconInput = Readonly<{
    machineId: string;
    workspacePath: string;
    relativePath?: string;
    serverId?: string | null;
    enabled?: boolean;
    timeoutMs?: number | null;
    refresh?: boolean;
}>;

const faviconCache = new Map<string, Promise<WorkspaceFaviconResult>>();
type FaviconRefreshListener = (result: Promise<WorkspaceFaviconResult>) => void;
const refreshListeners = new Map<string, Set<FaviconRefreshListener>>();

export function clearWorkspaceFaviconCacheForTests(): void {
    faviconCache.clear();
}

/** Subscribe to explicit revalidation of the same icon, without polling the daemon. */
export function subscribeToWorkspaceFaviconRefresh(input: ResolveWorkspaceFaviconInput, listener: FaviconRefreshListener): () => void {
    const key = buildWorkspaceFaviconCacheKey(input);
    const listeners = refreshListeners.get(key) ?? new Set<FaviconRefreshListener>();
    listeners.add(listener);
    refreshListeners.set(key, listeners);
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) refreshListeners.delete(key);
    };
}

export function resolveWorkspaceFavicon(input: ResolveWorkspaceFaviconInput): Promise<WorkspaceFaviconResult> {
    if (input.enabled === false) return Promise.resolve({ status: 'disabled' });
    const cacheKey = buildWorkspaceFaviconCacheKey(input);
    const cached = faviconCache.get(cacheKey);
    if (cached && !input.refresh) return cached;

    const promise = resolveWorkspaceFaviconUncached(input).then((result) => {
        if (input.relativePath && result.status === 'missing' && faviconCache.get(cacheKey) === promise) faviconCache.delete(cacheKey);
        return result;
    }, (error: unknown) => {
        if (faviconCache.get(cacheKey) === promise) faviconCache.delete(cacheKey);
        throw error;
    });
    faviconCache.set(cacheKey, promise);
    if (input.refresh) refreshListeners.get(cacheKey)?.forEach((listener) => listener(promise));
    return promise;
}

async function resolveWorkspaceFaviconUncached(input: ResolveWorkspaceFaviconInput): Promise<WorkspaceFaviconResult> {
    const payload = WorkspaceFaviconResolveRequestV1Schema.parse({
        workspacePath: input.workspacePath,
        ...(input.relativePath ? { relativePath: input.relativePath } : {}),
    } satisfies WorkspaceFaviconResolveRequestV1);

    const response = await machineRpcWithServerScope<unknown, WorkspaceFaviconResolveRequestV1>({
        machineId: input.machineId,
        serverId: input.serverId ?? undefined,
        timeoutMs: input.timeoutMs ?? undefined,
        method: RPC_METHODS.WORKSPACE_FAVICON_RESOLVE,
        payload,
    });

    const parsed = WorkspaceFaviconResolveResponseV1Schema.safeParse(response);
    if (!parsed.success || !parsed.data.success || !parsed.data.found) {
        return { status: 'missing' };
    }
    // Older daemons ignore the optional path and may return their auto-detected icon.
    if (input.relativePath && parsed.data.relativePath !== input.relativePath) return { status: 'missing' };

    return {
        status: 'found',
        uri: `data:${parsed.data.mimeType};base64,${parsed.data.contentBase64}`,
        relativePath: parsed.data.relativePath,
    };
}

function buildWorkspaceFaviconCacheKey(input: ResolveWorkspaceFaviconInput): string {
    return [
        input.serverId ?? '',
        input.machineId,
        input.workspacePath,
        input.relativePath ?? '',
    ].join('\0');
}
