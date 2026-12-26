import { describe, expect, it } from 'vitest';

import type { SessionListViewItem } from '@/sync/domains/state/storage';
import { filterCollapsedSessionListItems } from './sessionListCollapsedItems';

function session(id: string, groupKey: string, folderId: string | null, folderDepth: number): Extract<SessionListViewItem, { type: 'session' }> {
    return {
        type: 'session',
        session: { id, active: true, createdAt: 1, updatedAt: 1 } as any,
        section: 'active',
        groupKey,
        groupKind: folderId ? 'folder' : 'project',
        folderId,
        folderDepth,
        serverId: 'server-a',
    };
}

describe('filterCollapsedSessionListItems', () => {
    it('hides descendant folder headers and sessions when a folder is collapsed', () => {
        const parentGroupKey = 'folder:server-a:workspace-a:parent';
        const childGroupKey = 'folder:server-a:workspace-a:child';
        const items: SessionListViewItem[] = [
            { type: 'header', headerKind: 'active', title: 'Active', serverId: 'server-a' },
            { type: 'header', headerKind: 'project', title: '~/repo', groupKey: 'project-a', serverId: 'server-a' },
            {
                type: 'header',
                headerKind: 'folder',
                title: 'Parent',
                groupKey: parentGroupKey,
                serverId: 'server-a',
                folderId: 'parent',
                parentFolderId: null,
                depth: 1,
                sessionCount: 1,
            },
            session('parent-session', parentGroupKey, 'parent', 1),
            {
                type: 'header',
                headerKind: 'folder',
                title: 'Child',
                groupKey: childGroupKey,
                serverId: 'server-a',
                folderId: 'child',
                parentFolderId: 'parent',
                depth: 2,
                sessionCount: 1,
            },
            session('child-session', childGroupKey, 'child', 2),
            session('root-session', 'project-a', null, 0),
        ];

        const filtered = filterCollapsedSessionListItems(items, { [parentGroupKey]: true });

        expect(filtered.map((item) => item.type === 'header'
            ? `header:${item.headerKind}:${item.folderId ?? 'root'}`
            : `session:${item.session.id}`
        )).toEqual([
            'header:active:root',
            'header:project:root',
            'header:folder:parent',
            'session:root-session',
        ]);
    });
});

describe('filterCollapsedSessionListItems collapsed counts', () => {
    const headerOf = (items: SessionListViewItem[], title: string) =>
        items.find((item) => item.type === 'header' && item.title === title) as Extract<SessionListViewItem, { type: 'header' }>;

    it('reports how many sessions a collapsed project or section hides', () => {
        const items: SessionListViewItem[] = [
            { type: 'header', headerKind: 'active', title: 'Active', groupKey: 'active:server-a', serverId: 'server-a' },
            { type: 'header', headerKind: 'project', title: 'Happier', groupKey: 'project-a', section: 'active', serverId: 'server-a' },
            session('a', 'project-a', null, 0),
            session('b', 'project-a', null, 0),
            { type: 'header', headerKind: 'project', title: 'Other', groupKey: 'project-b', section: 'active', serverId: 'server-a' },
            session('c', 'project-b', null, 0),
        ];
        const projectCollapsed = filterCollapsedSessionListItems(items, { 'project-a': true });
        expect(headerOf(projectCollapsed, 'Happier').collapsedSessionCount).toBe(2);
        expect(headerOf(projectCollapsed, 'Other').collapsedSessionCount).toBeUndefined();
        const sectionCollapsed = filterCollapsedSessionListItems(items, { 'active:server-a': true });
        expect(headerOf(sectionCollapsed, 'Active').collapsedSessionCount).toBe(3);
    });

    it('counts subfolder sessions in a collapsed parent folder', () => {
        const parent = 'folder:parent';
        const child = 'folder:child';
        const items: SessionListViewItem[] = [
            { type: 'header', headerKind: 'active', title: 'Active', serverId: 'server-a' },
            { type: 'header', headerKind: 'folder', title: 'Parent', groupKey: parent, serverId: 'server-a', folderId: 'parent', parentFolderId: null, depth: 1, sessionCount: 1 },
            session('p', parent, 'parent', 1),
            { type: 'header', headerKind: 'folder', title: 'Child', groupKey: child, serverId: 'server-a', folderId: 'child', parentFolderId: 'parent', depth: 2, sessionCount: 1 },
            session('c', child, 'child', 2),
        ];
        expect(headerOf(filterCollapsedSessionListItems(items, { [parent]: true }), 'Parent').collapsedSessionCount).toBe(2);
    });
});

describe('filterCollapsedSessionListItems project headers shared by Active and Inactive', () => {
    const inactive = (id: string, groupKey: string) => ({ ...session(id, groupKey, null, 0), section: 'inactive' as const });
    const build = (): SessionListViewItem[] => [
        { type: 'header', headerKind: 'active', title: 'Active', serverId: 'server-a' },
        { type: 'header', headerKind: 'project', title: 'Happier', groupKey: 'project-a', section: 'active', serverId: 'server-a' },
        session('a1', 'project-a', null, 0),
        session('a2', 'project-a', null, 0),
        { type: 'header', headerKind: 'inactive', title: 'Inactive', serverId: 'server-a' },
        { type: 'header', headerKind: 'project', title: 'Happier', groupKey: 'project-a', section: 'inactive', serverId: 'server-a' },
        inactive('i1', 'project-a'),
        inactive('i2', 'project-a'),
        inactive('i3', 'project-a'),
    ];
    const counts = (items: SessionListViewItem[]) => items
        .filter((item): item is Extract<SessionListViewItem, { type: 'header' }> => item.type === 'header' && item.headerKind === 'project')
        .map((item) => item.collapsedSessionCount);

    it('collapses only the section that was toggled and counts it alone', () => {
        const activeOnly = filterCollapsedSessionListItems(build(), { 'project-a@active': true });
        expect(activeOnly.filter((item) => item.type === 'session')).toHaveLength(3);
        expect(counts(activeOnly)).toEqual([2, undefined]);
        const inactiveOnly = filterCollapsedSessionListItems(build(), { 'project-a@inactive': true });
        expect(inactiveOnly.filter((item) => item.type === 'session')).toHaveLength(2);
        expect(counts(inactiveOnly)).toEqual([undefined, 3]);
    });

    it('still honours a collapse stored under the bare group key in both sections', () => {
        expect(counts(filterCollapsedSessionListItems(build(), { 'project-a': true }))).toEqual([2, 3]);
    });

    it('lets an explicit section expand override a bare legacy collapse', () => {
        expect(counts(filterCollapsedSessionListItems(build(), { 'project-a': true, 'project-a@active': false }))).toEqual([undefined, 3]);
    });
});

describe('filterCollapsedSessionListItems with sessions repeated across sections', () => {
    it('counts only a section\'s own sessions on its heading, and every hidden row on a project heading', () => {
        const repeated = { ...session('off', 'project-a', null, 0), repeat: 'otherSection' as const };
        const items: SessionListViewItem[] = [
            { type: 'header', headerKind: 'active', title: 'Active', groupKey: 'active-a', serverId: 'server-a' },
            { type: 'header', headerKind: 'project', title: '~/repo', groupKey: 'project-a', section: 'active', serverId: 'server-a' },
            { ...session('pinned', 'project-a', null, 0), repeat: 'placed' },
            session('on', 'project-a', null, 0),
            repeated,
        ];
        const hiddenCount = (keys: Record<string, boolean>, index: number) => {
            const header = filterCollapsedSessionListItems(items, keys)[index];
            return header?.type === 'header' ? header.collapsedSessionCount : undefined;
        };

        expect(hiddenCount({ 'active-a': true }, 0)).toBe(2);
        expect(hiddenCount({ 'project-a@active': true }, 1)).toBe(3);
    });

    it('flags a section heading for a repeated session it hides, without counting it', () => {
        const base = session('off', 'project-a', null, 0);
        const items: SessionListViewItem[] = [
            { type: 'header', headerKind: 'active', title: 'Active', groupKey: 'active-a', serverId: 'server-a' },
            session('on', 'project-a', null, 0),
            { ...base, session: { ...base.session, presence: 'online', hasPendingPermissionRequests: true }, repeat: 'otherSection' },
        ];

        expect(filterCollapsedSessionListItems(items, { 'active-a': true })[0]).toMatchObject({
            collapsedSessionCount: 1,
            collapsedHasWarning: true,
        });
    });
});

describe('filterCollapsedSessionListItems collapsed attention flags', () => {
    it('flags red for a failed hidden session and yellow for one needing permission, nothing for others', () => {
        const withSession = (id: string, extra: Record<string, unknown>) => {
            const row = session(id, 'project-a', null, 0);
            return { ...row, session: { ...row.session, presence: 'online', ...extra } as any };
        };
        const header = { type: 'header', headerKind: 'project', title: 'Happier', groupKey: 'project-a', section: 'active', serverId: 'server-a' } as SessionListViewItem;
        const run = (rows: SessionListViewItem[]) => filterCollapsedSessionListItems([header, ...rows], { 'project-a@active': true })[0] as Extract<SessionListViewItem, { type: 'header' }>;
        const quiet = run([withSession('q', {})]);
        expect(quiet.collapsedHasFailed).toBe(false);
        expect(quiet.collapsedHasWarning).toBe(false);
        const warn = run([withSession('w', { hasPendingPermissionRequests: true })]);
        expect(warn.collapsedHasWarning).toBe(true);
        expect(warn.collapsedHasFailed).toBe(false);
    });
});
