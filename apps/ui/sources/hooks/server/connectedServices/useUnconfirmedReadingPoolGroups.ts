import * as React from 'react';
import { ConnectedServiceIdSchema, type ConnectedServiceAuthGroupV1, type ConnectedServiceId } from '@happier-dev/protocol';

import { useAuth } from '@/auth/context/AuthContext';
import { listConnectedServiceAuthGroupsV3 } from '@/sync/api/account/apiConnectedServiceAuthGroupsV3';

/** An account usage reading that the latest check could not confirm; `failedAtMs` names that failure. */
export type UnconfirmedReading = Readonly<{ serviceId: string; failedAtMs: number }>;

type LoadedGroups = Readonly<{ failedAtMs: number; groups: ReadonlyArray<ConnectedServiceAuthGroupV1> }>;

const NONE: ReadonlyMap<string, ReadonlyArray<ConnectedServiceAuthGroupV1>> = new Map();

/**
 * The account pools of each service that has a reading the latest check could not confirm. A pool
 * learns an account is used up from a session's failure, which the usage endpoint may not say, so it
 * is asked once per service for each new failure. Services whose readings are confirmed are never
 * asked, and nothing repeats on a timer: a new failure is the only demand.
 */
export function useUnconfirmedReadingPoolGroups(
    readings: readonly UnconfirmedReading[],
): ReadonlyMap<string, ReadonlyArray<ConnectedServiceAuthGroupV1>> {
    const credentials = useAuth().credentials ?? null;
    const [loaded, setLoaded] = React.useState<ReadonlyMap<string, LoadedGroups>>(new Map());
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
    const demandSignature = [...latestFailureByService].map(([serviceId, failedAtMs]) => `${serviceId}:${failedAtMs}`).sort().join('|');

    React.useEffect(() => {
        if (!credentials) return;
        let cancelled = false;
        for (const [serviceId, failedAtMs] of latestFailureByService) {
            void listConnectedServiceAuthGroupsV3(credentials, { serviceId }).then((groups) => {
                if (cancelled) return;
                setLoaded((previous) => new Map(previous).set(serviceId, { failedAtMs, groups }));
            }, () => {
                console.warn('[connectedServices] Failed to read account pools for a usage reading', { serviceId });
            });
        }
        return () => { cancelled = true; };
        // The signature is the demand; the map it came from is rebuilt on every render of the caller.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [credentials, demandSignature]);

    return React.useMemo(() => {
        const current = new Map<string, ReadonlyArray<ConnectedServiceAuthGroupV1>>();
        for (const [serviceId, failedAtMs] of latestFailureByService) {
            const entry = loaded.get(serviceId);
            // An answer to an older failure is still the pool's last word until the new one arrives.
            if (entry && entry.failedAtMs <= failedAtMs) current.set(serviceId, entry.groups);
        }
        return current.size === 0 ? NONE : current;
    }, [loaded, latestFailureByService]);
}
