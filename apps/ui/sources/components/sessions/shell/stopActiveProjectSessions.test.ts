import { describe, expect, it, vi } from 'vitest';

import type { SessionBulkActionTarget, SessionBulkMutationResult } from '@/components/sessions/actions/sessionBulkActionTypes';

import { stopActiveProjectSessions } from './stopActiveProjectSessions';

function target(sessionId: string, overrides?: Partial<SessionBulkActionTarget>): SessionBulkActionTarget {
    return { key: `server_a:${sessionId}`, sessionId, serverId: 'server_a', active: true, canStop: true, ...overrides };
}

function createHarness(
    targets: readonly SessionBulkActionTarget[],
    stop: (sessionId: string) => SessionBulkMutationResult = () => ({ success: true }),
) {
    return {
        targets,
        context: { stopSession: vi.fn(async (entry: SessionBulkActionTarget) => stop(entry.sessionId)) },
        confirmStop: vi.fn(async (_count: number) => true),
        reportFailure: vi.fn(),
    };
}

describe('stopActiveProjectSessions', () => {
    it('confirms with, and stops, only the sessions the user is able to stop', async () => {
        const harness = createHarness([target('own'), target('shared', { canStop: false }), target('ended', { active: false })]);

        await stopActiveProjectSessions(harness);

        expect(harness.confirmStop).toHaveBeenCalledWith(1);
        expect(harness.context.stopSession.mock.calls.map(([entry]) => entry.sessionId)).toEqual(['own']);
        expect(harness.reportFailure).not.toHaveBeenCalled();
    });

    it('does not ask when there is nothing to stop', async () => {
        const harness = createHarness([target('ended', { active: false })]);

        await stopActiveProjectSessions(harness);

        expect(harness.confirmStop).not.toHaveBeenCalled();
    });

    it('keeps stopping the rest when one fails, and reports the failure', async () => {
        const harness = createHarness(
            [target('broken'), target('fine')],
            (sessionId) => sessionId === 'broken' ? { success: false, message: 'Daemon refused' } : { success: true },
        );

        await stopActiveProjectSessions(harness);

        expect(harness.context.stopSession).toHaveBeenCalledTimes(2);
        const [result] = harness.reportFailure.mock.calls[0]!;
        expect(result.succeeded).toHaveLength(1);
        expect(result.failed.map((entry: { reason?: string }) => entry.reason)).toEqual(['Daemon refused']);
    });
});
