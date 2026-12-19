import * as React from 'react';
import { ConnectedServiceIdSchema, type ConnectedServiceAuthGroupV1, type ConnectedServiceId } from '@happier-dev/protocol';

import { useAuth } from '@/auth/context/AuthContext';
import { resolveAuthCredentialsScopeKey } from '@/auth/storage/resolveAuthCredentialsScopeKey';
import { useActiveServerSnapshot } from '@/hooks/server/useActiveServerSnapshot';
import { listConnectedServiceAuthGroupsV3 } from '@/sync/api/account/apiConnectedServiceAuthGroupsV3';

/** An account usage reading that the latest check could not confirm; `failedAtMs` names that failure. */
export type UnconfirmedReading = Readonly<{ serviceId: string; failedAtMs: number }>;

const NONE: ReadonlyMap<string, ReadonlyArray<ConnectedServiceAuthGroupV1>> = new Map();

/**
 * The account pools of each service that has a reading the latest check could not confirm. A pool
 * learns an account is used up from a session's failure, which the usage endpoint may not say, so it
 * is asked once per service for each new failure. Services whose readings are confirmed are never
 * asked, and nothing repeats on a timer: a new failure is the only demand.
 */
export function useUnconfirmedReadingPoolGroups(
    readings: readonly UnconfirmedReading[],
    fetchEnabled = true,
): ReadonlyMap<string, ReadonlyArray<ConnectedServiceAuthGroupV1>> {
    const credentials = useAuth().credentials ?? null;
    const credentialScope = React.useMemo(() => credentials ? resolveAuthCredentialsScopeKey(credentials) : null, [credentials]);
    const { serverId, serverUrl, generation } = useActiveServerSnapshot();
    const scope = React.useMemo(() => ({
        server: { serverId, serverUrl, generation },
        requested: new Map<ConnectedServiceId, { failedAtMs: number; controller: AbortController | null }>(),
    }), [credentialScope, serverId, serverUrl, generation]);
    const [loaded, setLoaded] = React.useState<{ scope: typeof scope; groups: typeof NONE } | null>(null);
    // The newest failure per service is all that is needed to ask again.
    const latestFailureByService = React.useMemo(() => {
        const latest = new Map<ConnectedServiceId, number>();
        for (const reading of readings) {
            const parsed = ConnectedServiceIdSchema.safeParse(reading.serviceId);
            if (!parsed.success) continue;
            latest.set(parsed.data, Math.max(latest.get(parsed.data) ?? 0, reading.failedAtMs));
        }
        return latest;
    }, [readings]);
    React.useEffect(() => {
        if (!fetchEnabled) return;
        return () => {
            for (const [serviceId, request] of scope.requested) {
                if (!request.controller) continue;
                request.controller.abort();
                scope.requested.delete(serviceId);
            }
        };
    }, [scope, fetchEnabled]);

    React.useEffect(() => {
        if (!credentials || !fetchEnabled) return;
        for (const [serviceId, failedAtMs] of latestFailureByService) {
            const previousRequest = scope.requested.get(serviceId);
            if (previousRequest && previousRequest.failedAtMs >= failedAtMs) continue;
            previousRequest?.controller?.abort();
            const controller = new AbortController();
            const request: { failedAtMs: number; controller: AbortController | null } = { failedAtMs, controller };
            scope.requested.set(serviceId, request);
            void listConnectedServiceAuthGroupsV3(credentials, {
                serviceId, expectedServer: scope.server, signal: controller.signal,
            }).then((groups) => {
                if (controller.signal.aborted) return;
                request.controller = null;
                setLoaded((previous) => ({
                    scope,
                    groups: new Map(previous?.scope === scope ? previous.groups : undefined).set(serviceId, groups),
                }));
            }, (error: unknown) => {
                if (controller.signal.aborted) return;
                request.controller = null;
                if (error instanceof Error && error.name === 'AbortError') return;
                console.warn('[connectedServices] Failed to read account pools for a usage reading', { serviceId });
            });
        }
    }, [credentials, fetchEnabled, latestFailureByService, scope]);

    return React.useMemo(() => {
        if (loaded?.scope !== scope) return NONE;
        const current = new Map<string, ReadonlyArray<ConnectedServiceAuthGroupV1>>();
        for (const serviceId of latestFailureByService.keys()) {
            const groups = loaded.groups.get(serviceId);
            if (groups) current.set(serviceId, groups);
        }
        return current.size === 0 ? NONE : current;
    }, [loaded, latestFailureByService, scope]);
}
