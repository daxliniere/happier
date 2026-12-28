import { describe, expect, it, vi } from 'vitest';

import { buildSessionListViewData, type SessionListViewItem } from '@/sync/domains/session/listing/sessionListViewData';
import { listProjectHistoryTargets, importProjectHistory } from './projectHistoryImport';

const header = {
    type: 'header', headerKind: 'project', serverId: 's', groupKey: 'server:s:project:a', title: 'Same name',
    workspaceScopeHint: { serverId: 's', machineId: 'm', rootPath: '/a' },
} as const;

function row(id: string, groupKey: string = header.groupKey): Extract<SessionListViewItem, { type: 'session' }> {
    return {
        type: 'session', serverId: 's', groupKey, section: 'inactive',
        session: {
            id, seq: 0, createdAt: 0, updatedAt: 0, active: false, activeAt: 0, metadataVersion: 1,
            agentStateVersion: 0, thinking: false, thinkingAt: 0, presence: 0,
            metadata: { machineId: 'm', path: '/a', directSessionV1: { v: 1, providerId: 'codex' } },
        },
    };
}

describe('project history import', () => {
    it('includes only matching project members when inactive sessions are grouped by date', () => {
        const active = { ...row('active').session, active: true };
        const other = row('other').session;
        const items = buildSessionListViewData({
            active, history: row('history').session, other: { ...other, metadata: { ...other.metadata!, path: '/ab' } },
        }, {}, { serverScope: { serverId: 's' }, groupInactiveSessionsByProject: false });
        const project = items.find(item => item.type === 'header' && item.headerKind === 'project');
        if (project?.type !== 'header') throw new Error('Missing active project');
        expect(listProjectHistoryTargets(items, project).map(t => t.sessionId)).toEqual(['active', 'history']);
    });

    it.each(['active', 'inactive'] as const)('uses the same whole project from the %s header', (section) => {
        const items: SessionListViewItem[] = [
            { ...row('one'), section: 'active' }, row('two', `${header.groupKey}:folder:f`), row('one'),
            row('other', `${header.groupKey}2`), { ...row('foreign'), serverId: 'other' },
            { ...row('shared'), session: { ...row('shared').session, owner: 'someone' } },
            { ...row('stored'), session: { ...row('stored').session, metadata: { path: '/a' } } },
            { ...row('moved'), session: { ...row('moved').session, metadata: { ...row('moved').session.metadata!, machineId: 'other' } } },
        ];
        expect(listProjectHistoryTargets(items, { ...header, section }).map(t => t.sessionId)).toEqual(['one', 'two']);
        expect(listProjectHistoryTargets(items, { ...header, groupKey: undefined })).toEqual([]);
    });

    it('checks membership again after confirmation and continues past a failed import', async () => {
        const rows = [row('gone'), row('bad'), row('ok')];
        const targets = () => listProjectHistoryTargets(rows, header);
        const run = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true);
        const result = await importProjectHistory(targets, async () => { rows.shift(); return true; }, run);
        expect(run.mock.calls.map(([target]) => target.sessionId)).toEqual(['bad', 'ok']);
        expect(result).toEqual({ succeeded: 1, failed: 1, skipped: 1 });
        run.mockClear();
        expect(await importProjectHistory(targets, async () => false, run)).toBeNull();
        expect(run).not.toHaveBeenCalled();
    });
});
