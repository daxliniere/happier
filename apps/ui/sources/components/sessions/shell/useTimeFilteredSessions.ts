import * as React from 'react';

import { useSessionListRuntimeNowMs, useSessionListRuntimeWake } from '@/hooks/session/sessionListRuntimeClock';
import type { SessionListViewItem } from '@/sync/domains/session/listing/sessionListViewData';
import { projectSessionsByCreationTime, sessionTimeCutoff, sessionTimeWindow, type SessionTimeFilter } from './sessionTimeFilter';
import { useSessionListSnapshotWhenInactive } from './surface/useSessionListSnapshotWhenInactive';

export function useTimeFilteredSessions(
    data: SessionListViewItem[] | null,
    filter: SessionTimeFilter | null | undefined,
    active: boolean,
): SessionListViewItem[] | null {
    const source = filter ? data : null;
    const previous = React.useRef<ReturnType<typeof projectSessionsByCreationTime> | undefined>(undefined);
    const rows = React.useMemo(() => source ? projectSessionsByCreationTime(source, previous.current) : undefined, [source]);
    React.useEffect(() => { previous.current = rows; }, [rows]);

    const now = useSessionListSnapshotWhenInactive(filter ? Date.now() : 0, active);
    const since = filter ? sessionTimeCutoff(filter, now) : null;
    const { start, end } = rows && since !== null ? sessionTimeWindow(rows, since, now) : { start: 0, end: 0 };
    // A server clock ahead of this device can put a row beyond the upper bound.
    const nextArrival = rows?.[start - 1]?.session.createdAt ?? Infinity;
    const nextExpiry = rows && end > start && since !== null && filter?.mode === 'duration'
        ? rows[end - 1].session.createdAt + (now - since) + 1
        : Infinity;
    const wake = Math.min(nextArrival, nextExpiry);
    const enabled = active && Number.isFinite(wake);
    useSessionListRuntimeNowMs(enabled);
    // Long periods can exceed the signed 32-bit timer limit.
    useSessionListRuntimeWake(enabled ? Math.min(wake, now + 2_147_483_647) : null, enabled);
    const visible = React.useMemo(() => rows?.slice(start, end), [rows, start, end]);
    return visible ?? data;
}
