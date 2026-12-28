import * as React from 'react';

import { useSessionListRuntimeNowMs, useSessionListRuntimeWake } from '@/hooks/session/sessionListRuntimeClock';
import type { SessionListViewItem } from '@/sync/domains/session/listing/sessionListViewData';
import { filterSessionsByTime, sessionTimeCutoff, type SessionTimeFilter } from './sessionTimeFilter';

export function useTimeFilteredSessions(
    data: SessionListViewItem[] | null,
    filter: SessionTimeFilter | null | undefined,
    active: boolean,
): SessionListViewItem[] | null {
    const enabled = active && !!filter;
    const clock = useSessionListRuntimeNowMs(enabled);
    const result = React.useMemo(() => {
        if (!filter || !data) return null;
        const now = Math.max(clock, Date.now());
        const since = sessionTimeCutoff(filter, now);
        const rows = since === null ? [] : filterSessionsByTime(data, since, now);
        const oldest = rows.at(-1);
        // A server clock ahead of this device can also put a row beyond the upper bound.
        let wake = oldest && since !== null && filter.mode === 'duration'
            ? oldest.session.createdAt + (now - since) + 1
            : Infinity;
        for (const item of data) {
            if (item.type === 'session' && item.session.createdAt > now) wake = Math.min(wake, item.session.createdAt);
        }
        // Long periods can exceed the signed 32-bit timer limit.
        return { rows, wake: Number.isFinite(wake) ? Math.min(wake, now + 2_147_483_647) : null };
    }, [clock, data, filter]);
    useSessionListRuntimeWake(result?.wake ?? null, enabled);
    return result?.rows ?? data;
}
