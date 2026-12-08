import * as React from 'react';

import { useSetting } from '@/sync/domains/state/storage';
import { resolveWorkspaceFavicon } from '@/sync/ops/workspaceFavicon';

export type ProjectIconSource = Readonly<{
    id: string;
    serverId?: string | null;
    machineId: string;
    rootPath: string;
    iconPath?: string | null;
    iconUri?: string | null;
}>;

/**
 * Project icons for a picker list, keyed by source id. Uploaded icons are already in hand; the rest are
 * resolved from each project's machine. A source with no icon has no entry. `sources` must be memoised.
 */
export function useProjectIconUris(sources: readonly ProjectIconSource[]): Readonly<Record<string, string>> {
    const faviconsEnabled = useSetting('workspaceFaviconsEnabled') !== false;
    const [detected, setDetected] = React.useState<Readonly<Record<string, string>>>({});
    React.useEffect(() => {
        let cancelled = false;
        setDetected((current) => (Object.keys(current).length === 0 ? current : {}));
        if (!faviconsEnabled) return undefined;
        for (const source of sources) {
            if (source.iconUri) continue;
            void resolveWorkspaceFavicon({
                serverId: source.serverId ?? undefined,
                machineId: source.machineId,
                workspacePath: source.rootPath,
                ...(source.iconPath ? { relativePath: source.iconPath } : {}),
            }).then((result) => {
                if (!cancelled && result.status === 'found') setDetected((current) => ({ ...current, [source.id]: result.uri }));
            }, () => {});
        }
        return () => { cancelled = true; };
    }, [faviconsEnabled, sources]);

    return React.useMemo(() => {
        const uris: Record<string, string> = { ...detected };
        for (const source of sources) {
            if (source.iconUri) uris[source.id] = source.iconUri;
        }
        return uris;
    }, [detected, sources]);
}
