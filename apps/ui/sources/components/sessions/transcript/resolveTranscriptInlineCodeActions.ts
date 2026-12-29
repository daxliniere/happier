import { fileSearchCache, type FileItem, type FileSuggestionScope } from '@/sync/domains/input/suggestionFile';
import { isSafeWorkspaceRelativePath } from '@/utils/path/isSafeWorkspaceRelativePath';
import {
    resolveWorkspaceFileReference,
    type ResolvedWorkspaceFileReference,
} from '@/utils/workspaceFileReferences/resolveWorkspaceFileReference';

export type TranscriptInlineCodeAction = Readonly<{
    id: 'open-file' | 'open-folder';
    onPress: () => void;
}>;

type StatResult = Readonly<{ success: boolean; exists?: boolean; kind?: string }>;
type StatKind = 'file' | 'directory';

const DEFAULT_TIMEOUT_MS = 400;
const CACHE_TTL_MS = 15_000;
const MAX_CACHED_PATHS = 64;
const MAX_TEXT_LENGTH = 4096;

const statCache = new Map<string, Readonly<{ result: Promise<StatKind | null | undefined>; expiresAt: number }>>();
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

export function clearTranscriptInlineCodeResolutionCache(): number {
    const removed = statCache.size;
    clearTimeout(expiryTimer);
    expiryTimer = undefined;
    statCache.clear();
    return removed;
}

// Entries are written in expiry order. One timer also clears paths when the transcript is idle.
function expireCachedPaths(): void {
    expiryTimer = undefined;
    const now = Date.now();
    for (const [key, entry] of statCache) {
        if (entry.expiresAt > now && statCache.size <= MAX_CACHED_PATHS) {
            expiryTimer = setTimeout(expireCachedPaths, entry.expiresAt - now);
            break;
        }
        statCache.delete(key);
    }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> {
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(undefined), timeoutMs);
        promise.then(
            (value) => { clearTimeout(timer); resolve(value); },
            () => { clearTimeout(timer); resolve(undefined); },
        );
    });
}

// CT100 exposes /GGGG/projects to Windows as the PROJECTS folder of the GGGG share on GGGG.
const PROJECTS_ROOT = '/GGGG/projects';
const PROJECTS_SHARE = '//GGGG/GGGG/PROJECTS';

function childOf(path: string, root: string): string | null {
    if (path.slice(0, root.length + 1).toLowerCase() !== `${root.toLowerCase()}/`) return null;
    const child = path.slice(root.length + 1).replace(/\/+$/, '');
    return isSafeWorkspaceRelativePath(child) ? child : null;
}

/**
 * Maps `\\host\share\...` onto a local path: workspace-relative when it points inside the session's
 * workspace, or an absolute path for anything else on this machine's projects share (agents hand
 * Windows users UNC paths). The share is never contacted: only the mapped local path reaches the
 * machine. Anything else stays rejected.
 */
function mapUncToLocal(text: string, workspacePath: string | null | undefined): string | null {
    if (!workspacePath) return null;
    const workspace = workspacePath.replace(/\\/g, '/').replace(/\/+$/, '');
    const onProjectsShare = /^\/GGGG\/projects(?:\/|$)/i.test(workspace);
    const root = onProjectsShare ? `//GGGG${workspace}` : workspace;
    if (!/^\/\/[^/]+\/[^/]+/.test(root)) return null;
    const path = text.replace(/\\/g, '/');
    const child = childOf(path, root);
    if (child !== null) return child;
    const shared = onProjectsShare ? childOf(path, PROJECTS_SHARE) : null;
    return shared === null ? null : `${PROJECTS_ROOT}/${shared}`;
}

function withFilePath(reference: ResolvedWorkspaceFileReference, filePath: string): ResolvedWorkspaceFileReference {
    return { ...reference, filePath, ...(reference.anchor ? { anchor: { ...reference.anchor, filePath } } : {}) };
}

function findUniqueIndexedEntry(files: readonly FileItem[], name: string): FileItem | null {
    let match: FileItem | null = null;
    for (const item of files) {
        if (item.fileName.replace(/\/+$/, '') !== name) continue;
        if (match) return null;
        match = item;
    }
    return match;
}

/**
 * Decides whether a double-clicked inline code span names something that exists on the session's
 * machine. Returns the actions to offer, or null when the span should simply be copied.
 *
 * Costs one capped `stat` per distinct path (cached briefly); a warm in-memory file index is only
 * consulted for bare names, and never triggers a workspace scan.
 */
export async function resolveTranscriptInlineCodeActions(params: Readonly<{
    text: string;
    canOpenFiles: boolean;
    sessionId: string;
    workspacePath: string | null | undefined;
    openFile: (target: Readonly<{ filePath: string; anchor?: ResolvedWorkspaceFileReference['anchor'] }>) => void;
    openFolder: (path: string) => void;
    statFile: (sessionId: string, path: string) => Promise<StatResult>;
    resolveFileSuggestionScope?: () => FileSuggestionScope | null;
    getIndexedFiles?: (scope: FileSuggestionScope) => readonly FileItem[];
    timeoutMs?: number;
}>): Promise<readonly TranscriptInlineCodeAction[] | null> {
    if (!params.canOpenFiles) return null;
    const original = params.text.trim();
    if (!original || original.length > MAX_TEXT_LENGTH || /[\r\n]/.test(original)) return null;
    const fromUnc = /^[\\/]{2}/.test(original);
    const text = fromUnc ? mapUncToLocal(original, params.workspacePath) : original;
    if (!text || (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^file:\/\//i.test(text))) return null;
    const candidate = text.length > 1 ? text.replace(/\/+$/, '') : text;
    if (candidate === '.' || candidate === '..' || candidate === '') return null;

    // Inline code is literal text, not a URL: keep `%41` as written instead of decoding it to `A`.
    const literal = /^file:\/\//i.test(candidate) ? candidate : candidate.replace(/%/g, '%25');
    const resolved = resolveWorkspaceFileReference({ url: literal, workspacePath: params.workspacePath });
    if (!resolved) return null;
    // Stripping a `:1` or `#L1` anchor can leave a dot segment the mapping never saw.
    if (fromUnc && resolved.filePath.split('/').some((segment) => segment === '.' || segment === '..')) return null;
    // Network shares are never contacted on a double click; the viewer must open them deliberately.
    if (/^[\\/]{2}/.test(text) || /^[\\/]{2}/.test(resolved.filePath)) return null;
    // Prose and commands never reach the machine; only a spaced span that contains a separator can be a path.
    if (/\s/.test(original) && !/[\\/]/.test(original)) return null;

    const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const scope = params.resolveFileSuggestionScope?.() ?? null;
    const targetKey = scope ? `${scope.serverId ?? ''}\u0000${scope.machineId}\u0000${scope.path}` : '';
    const lookup = async (path: string): Promise<StatKind | null | undefined> => {
        const key = `${params.sessionId}\u0000${targetKey}\u0000${params.workspacePath ?? ''}\u0000${path}`;
        const cached = statCache.get(key);
        if (cached && cached.expiresAt > Date.now()) return withTimeout(cached.result, timeoutMs);
        // The RPC has no cancellation handle. Share it across gestures, each with its own deadline.
        const result = params.statFile(params.sessionId, path).then((stat): StatKind | null | undefined => {
            if (!stat.success) return undefined;
            return stat.exists && (stat.kind === 'file' || stat.kind === 'directory') ? stat.kind : null;
        }, () => undefined);
        statCache.delete(key);
        statCache.set(key, { result, expiresAt: Date.now() + CACHE_TTL_MS });
        void result.then((kind) => {
            if (kind === undefined && statCache.get(key)?.result === result) statCache.delete(key);
        });
        if (expiryTimer === undefined || statCache.size > MAX_CACHED_PATHS) {
            clearTimeout(expiryTimer);
            expireCachedPaths();
        }
        return withTimeout(result, timeoutMs);
    };

    const toActions = (reference: ResolvedWorkspaceFileReference, kind: StatKind): readonly TranscriptInlineCodeAction[] | null => {
        if (kind === 'file') {
            return [{
                id: 'open-file',
                onPress: () => params.openFile({
                    filePath: reference.filePath,
                    ...(reference.anchor ? { anchor: reference.anchor } : {}),
                }),
            }];
        }
        // The file browser only reveals workspace-relative folders.
        if (!isSafeWorkspaceRelativePath(reference.filePath)) return null;
        return [{ id: 'open-folder', onPress: () => params.openFolder(reference.filePath) }];
    };

    const kind = await lookup(resolved.filePath);
    if (kind) return toActions(resolved, kind);
    if (kind === undefined || /[\\/]/.test(original) || resolved.filePath.includes('/')) return null;

    if (!scope) return null;
    const indexed = (params.getIndexedFiles ?? ((s) => fileSearchCache.getAllFiles(s)))(scope);
    const entry = findUniqueIndexedEntry(indexed, resolved.filePath);
    if (!entry) return null;
    return toActions(withFilePath(resolved, entry.fullPath.replace(/\/+$/, '')), entry.fileType === 'folder' ? 'directory' : 'file');
}
