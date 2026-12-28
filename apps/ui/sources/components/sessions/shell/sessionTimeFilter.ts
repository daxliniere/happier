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

export function filterSessionsByTime(items: readonly SessionListViewItem[], since: number, now: number): SessionRow[] {
    const rows: SessionRow[] = [];
    for (const item of items) {
        if (item.type !== 'session' || item.repeat) continue;
        const { session, serverId, serverName, workspace } = item;
        if (session.createdAt >= since && session.createdAt <= now) {
            // Keep identity and workspace actions, not the original section's indentation or placement.
            rows.push({ type: 'session', session, serverId, serverName, workspace, variant: 'default' });
        }
    }
    return rows.sort((a, b) => b.session.createdAt - a.session.createdAt);
}
