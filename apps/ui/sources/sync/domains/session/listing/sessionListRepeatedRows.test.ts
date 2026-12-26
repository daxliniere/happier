import { describe, expect, it } from 'vitest';

import { computeVisibleSessionListIndex, type ComputeVisibleSessionListIndexParams } from './computeVisibleSessionListIndex';
import { buildSessionListIndexFromViewData, buildSessionListIndexNodeId, type SessionListIndexItem } from './sessionListIndex';
import { buildSessionListViewDataFromIndex } from './sessionListViewDataFromIndex';
import type { SessionListRenderableSession } from './sessionListRenderable';
import type { SessionListViewItem } from './sessionListViewData';

type Section = 'active' | 'inactive';

const PROJECT_A = 'server:s1:project:a';
const PROJECT_B = 'server:s1:project:b';

function sectionHeader(section: Section): SessionListViewItem {
    return { type: 'header', title: section, headerKind: section, serverId: 's1' };
}

function projectHeader(groupKey: string, section: Section): SessionListViewItem {
    return { type: 'header', title: groupKey, headerKind: 'project', groupKey, section, serverId: 's1' };
}

function folderHeader(projectGroupKey: string, folderId: string, depth = 0): SessionListViewItem {
    return {
        type: 'header', title: folderId, headerKind: 'folder', groupKey: `${projectGroupKey}:folder:${folderId}`,
        folderId, depth, serverId: 's1',
    };
}

function row(
    id: string,
    section: Section,
    projectGroupKey: string,
    options: Readonly<{ folderId?: string; session?: Partial<SessionListRenderableSession> }> = {},
): SessionListViewItem {
    return {
        type: 'session',
        session: {
            id, seq: 0, createdAt: 1, updatedAt: 1, active: section === 'active', activeAt: 0, archivedAt: null,
            metadataVersion: 0, agentStateVersion: 0, metadata: null, thinking: false, thinkingAt: 0, presence: 0,
            ...options.session,
        },
        section,
        groupKey: options.folderId ? `${projectGroupKey}:folder:${options.folderId}` : projectGroupKey,
        groupKind: options.folderId ? 'folder' : 'project',
        variant: 'no-path',
        serverId: 's1',
        ...(options.folderId ? { folderId: options.folderId, folderDepth: 1 } : {}),
    };
}

function project(
    source: SessionListViewItem[],
    params: Partial<ComputeVisibleSessionListIndexParams> = {},
    previous?: SessionListViewItem[],
) {
    const sourceIndex = buildSessionListIndexFromViewData(source)!;
    const sessions = new Map(source.flatMap((item) => (item.type === 'session' ? [[item.session.id, item.session] as const] : [])));
    const index = computeVisibleSessionListIndex({
        source: sourceIndex,
        resolveSessionRow: (_serverId, sessionId) => sessions.get(sessionId) ?? null,
        hideInactiveSessions: false,
        showAllProjectSessions: true,
        pinnedSessionKeysV1: [],
        sessionListGroupOrderV1: {},
        presentation: { enabled: false, presentation: 'grouped' },
        ...params,
    })!;
    return { sourceIndex, index, view: buildSessionListViewDataFromIndex({ index, source, sourceIndex, previous })! };
}

function outline(index: ReadonlyArray<SessionListIndexItem>): string[] {
    return index.map((item) => {
        if (item.type === 'session') return `${item.sessionId}${item.repeat ? ` (${item.repeat})` : ''}`;
        return `# ${[item.headerKind, item.folderId ?? (item.headerKind === 'project' ? item.groupKey : null), item.section].filter(Boolean).join(' ')}`;
    });
}

describe('show all sessions in Project', () => {
    const source = [
        sectionHeader('active'),
        projectHeader(PROJECT_A, 'active'),
        row('a-on', 'active', PROJECT_A),
        sectionHeader('inactive'),
        projectHeader(PROJECT_A, 'inactive'),
        row('a-off', 'inactive', PROJECT_A),
        projectHeader(PROJECT_B, 'inactive'),
        row('b-off', 'inactive', PROJECT_B),
    ];

    it('leaves the list untouched while the option is off', () => {
        const { index, sourceIndex } = project(source, { showAllProjectSessions: false });
        expect(index).toBe(sourceIndex);
    });

    it('lists active then inactive sessions under both headers of a project, and adds no header', () => {
        expect(outline(project(source).index)).toEqual([
            '# active',
            `# project ${PROJECT_A} active`,
            'a-on',
            'a-off (otherSection)',
            '# inactive',
            `# project ${PROJECT_A} inactive`,
            'a-on (otherSection)',
            'a-off',
            `# project ${PROJECT_B} inactive`,
            'b-off',
        ]);
    });

    it('files a repeated row under the section that shows it, so collapsing one header hides only its own rows', () => {
        const { view } = project(source);
        const sections = view.flatMap((item) => (item.type === 'session' ? [`${item.session.id}:${item.section}`] : []));
        expect(sections).toEqual(['a-on:active', 'a-off:active', 'a-on:inactive', 'a-off:inactive', 'b-off:inactive']);
    });

    it('keeps a pinned session in its project, including a project whose only session is pinned', () => {
        const { index } = project(source, { pinnedSessionKeysV1: ['s1:a-on', 's1:b-off'] });
        expect(outline(index)).toEqual([
            '# pinned',
            'a-on',
            'b-off',
            '# active',
            `# project ${PROJECT_A} active`,
            'a-on (placed)',
            'a-off (otherSection)',
            '# inactive',
            `# project ${PROJECT_A} inactive`,
            'a-on (otherSection)',
            'a-off',
            `# project ${PROJECT_B} inactive`,
            'b-off (placed)',
        ]);
        const placed = index.find((item) => item.type === 'session' && item.repeat === 'placed');
        expect(placed).toMatchObject({ pinned: true, groupKind: 'project', variant: 'no-path' });
    });

    it('keeps a session in its project while the attention band holds it', () => {
        const waiting = source.map((item) => (item.type === 'session' && item.session.id === 'a-on'
            ? row('a-on', 'active', PROJECT_A, {
                session: {
                    presence: 'online',
                    latestTurnStatus: 'in_progress',
                    latestTurnStatusObservedAt: Date.now() - 1_000,
                    hasPendingPermissionRequests: true,
                },
            })
            : item));
        const { index } = project(waiting, { attentionPromotion: { mode: 'global' } });
        expect(outline(index).filter((line) => line.startsWith('a-on'))).toEqual(['a-on', 'a-on (placed)', 'a-on (otherSection)']);
    });

    it('does not bring hidden inactive sessions back', () => {
        expect(outline(project(source, { hideInactiveSessions: true }).index)).toEqual([
            '# active',
            `# project ${PROJECT_A} active`,
            'a-on',
        ]);
    });

    it('puts repeated folder sessions in the matching folder of the other section', () => {
        const { index } = project([
            sectionHeader('active'), projectHeader(PROJECT_A, 'active'),
            folderHeader(PROJECT_A, 'one'), folderHeader(PROJECT_A, 'child', 1),
            folderHeader(PROJECT_A, 'two'), row('two-on', 'active', PROJECT_A, { folderId: 'two' }),
            row('root-on', 'active', PROJECT_A),
            sectionHeader('inactive'), projectHeader(PROJECT_A, 'inactive'),
            folderHeader(PROJECT_A, 'one'), folderHeader(PROJECT_A, 'child', 1),
            row('one-off', 'inactive', PROJECT_A, { folderId: 'one' }),
            folderHeader(PROJECT_A, 'two'), row('two-off', 'inactive', PROJECT_A, { folderId: 'two' }),
        ]);
        expect(outline(index)).toEqual([
            '# active', `# project ${PROJECT_A} active`,
            '# folder one', '# folder child', 'one-off (otherSection)',
            '# folder two', 'two-on', 'two-off (otherSection)',
            'root-on',
            '# inactive', `# project ${PROJECT_A} inactive`,
            '# folder one', '# folder child', 'one-off',
            '# folder two', 'two-on (otherSection)', 'two-off',
            'root-on (otherSection)',
        ]);
    });

    it('lists a session directly under the project when the other section has no such folder', () => {
        const { index } = project([
            sectionHeader('active'), projectHeader(PROJECT_A, 'active'), row('a-on', 'active', PROJECT_A),
            sectionHeader('inactive'), projectHeader(PROJECT_A, 'inactive'),
            folderHeader(PROJECT_A, 'one'), row('one-off', 'inactive', PROJECT_A, { folderId: 'one' }),
        ]);
        expect(index.find((item) => item.type === 'session' && item.sessionId === 'one-off' && item.repeat))
            .toMatchObject({ section: 'active', groupKey: PROJECT_A, groupKind: 'project', folderId: null, folderDepth: 0 });
    });

    it('keeps active sessions first when a folder session falls back to the project', () => {
        const { index } = project([
            sectionHeader('active'), projectHeader(PROJECT_A, 'active'),
            folderHeader(PROJECT_A, 'one'), row('one-on', 'active', PROJECT_A, { folderId: 'one' }),
            sectionHeader('inactive'), projectHeader(PROJECT_A, 'inactive'),
            folderHeader(PROJECT_A, 'two'), row('two-off', 'inactive', PROJECT_A, { folderId: 'two' }),
            row('root-off', 'inactive', PROJECT_A),
        ]);
        const lines = outline(index);
        expect(lines.slice(lines.indexOf('# inactive'))).toEqual([
            '# inactive', `# project ${PROJECT_A} inactive`,
            '# folder two', 'two-off',
            'one-on (otherSection)', 'root-off',
        ]);
    });

    it('gives every row its own identity and keeps row objects across an unchanged rebuild', () => {
        const pinned = { pinnedSessionKeysV1: ['s1:a-on'] };
        const first = project(source, pinned);
        const nodeIds = first.index.map(buildSessionListIndexNodeId);
        expect(new Set(nodeIds).size).toBe(nodeIds.length);
        expect(project(source, pinned, first.view).view).toBe(first.view);
    });
});
