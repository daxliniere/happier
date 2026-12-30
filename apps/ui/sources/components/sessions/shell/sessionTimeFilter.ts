import { readSessionListMeaningfulActivityAt } from '@/sync/domains/session/listing/sessionListOrderingRules';
import type { SessionListViewItem } from '@/sync/domains/session/listing/sessionListViewData';

export type SessionTimeFilter = Readonly<{
    mode: 'duration' | 'date';
    days: string;
    hours: string;
    minutes: string;
    date: string;
}>;

export function sessionTimeCutoff(filter: SessionTimeFilter, now: number): number | null {
    if (filter.mode === 'date') {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(filter.date.trim());
        if (!match) return null;
        const [, year, month, day] = match.map(Number);
        const local = new Date(year, month - 1, day);
        if (local.getFullYear() !== year || local.getMonth() !== month - 1 || local.getDate() !== day) return null;
        return local.getTime() <= now ? local.getTime() : null;
    }
    const { days, hours, minutes } = filter;
    if (![days, hours, minutes].every(value => /^\d*$/.test(value.trim()))) return null;
    const elapsed = ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60_000;
    return Number.isSafeInteger(elapsed) && elapsed > 0 ? now - elapsed : null;
}

type SessionRow = Extract<SessionListViewItem, { type: 'session' }>;

export function projectSessionsByActivity(items: readonly SessionListViewItem[], previous?: SessionRow[]): SessionRow[] {
    const rows: SessionRow[] = [];
    const prior = new Map(previous?.map(row => [row.session, row]));
    for (const item of items) {
        if (item.type !== 'session' || item.repeat || !readSessionListMeaningfulActivityAt(item.session)) continue;
        const { session, serverId, serverName, workspace } = item;
        const cached = prior.get(session);
        if (cached && cached.serverId === serverId && cached.serverName === serverName && cached.workspace === workspace) {
            rows.push(cached);
        } else {
            // Keep identity and workspace actions, not the original section's indentation or placement.
            // The shared groupKey stacks the flat rows like one group; without it each row gets end-of-group spacing.
            rows.push({ type: 'session', session, serverId, serverName, workspace, variant: 'default', groupKey: 'time-filter' });
        }
    }
    rows.sort((a, b) => readSessionListMeaningfulActivityAt(b.session) - readSessionListMeaningfulActivityAt(a.session));
    return previous && previous.length === rows.length && rows.every((row, i) => row === previous[i]) ? previous : rows;
}

export function sessionTimeWindow(rows: readonly SessionRow[], since: number, now: number) {
    let start = 0;
    while (start < rows.length && readSessionListMeaningfulActivityAt(rows[start].session) > now) start++;
    let end = start;
    while (end < rows.length && readSessionListMeaningfulActivityAt(rows[end].session) >= since) end++;
    return { start, end };
}
