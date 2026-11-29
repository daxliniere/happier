import type { SessionRuntimeIssueV1 } from '@happier-dev/protocol';

import { hasMeaningfulActivityAfterRuntimeIssue } from '@/components/sessions/usageLimitRecovery/sessionUsageLimitActivityStaleness';
import { deriveSessionAttentionState } from '@/sync/domains/session/attention/deriveSessionAttentionState';
import { derivePendingRequestFlagsFromSession } from '@/sync/domains/session/pending/listPendingSessionRequests';
import type { Session } from '@/sync/domains/state/storageTypes';
import type { SessionListRenderableSession } from '@/sync/domains/session/listing/sessionListRenderable';
import type { StorageState } from '@/sync/store/types';

type SessionStatusRecord = Session | SessionListRenderableSession;

type ObservedSession = Readonly<{
    record: SessionStatusRecord | undefined;
    /** Occurrence time of the newest failure reported (or present at first sighting). */
    failureAt: number | null;
    /** The unresolved usage-limit failure blocking the session. */
    usageLimitIssue: SessionRuntimeIssueV1 | null;
    usageLimitResumeProven: boolean;
    /** The usage-limit failure whose resume was already reported. */
    resumedFromUsageLimitAt: number | null;
}>;

export type SessionSoundWatcherState = Pick<StorageState, 'sessions' | 'sessionListRenderables'>;
export type SessionSoundEvent = 'completed' | 'failed' | 'resumedAfterUsageLimit';

/** Hidden sessions can receive turn and request updates on the list row alone. */
function readStatusRecord(state: SessionSoundWatcherState, sessionId: string): SessionStatusRecord | undefined {
    return state.sessionListRenderables[sessionId] ?? state.sessions[sessionId];
}

/** When the record's latest turn failed (the red status), the failure's occurrence time; otherwise null. */
function readFailureAt(record: SessionStatusRecord | undefined): number | null {
    if (!record) return null;
    const state = deriveSessionAttentionState({
        latestTurnStatus: record.latestTurnStatus,
        lastRuntimeIssue: record.lastRuntimeIssue,
    });
    if (state !== 'failed') return null;
    const occurredAt = record.lastRuntimeIssue?.occurredAt;
    return typeof occurredAt === 'number' && Number.isFinite(occurredAt) ? occurredAt : null;
}

function readUsageLimitIssue(record: SessionStatusRecord | undefined): SessionRuntimeIssueV1 | null {
    const issue = record?.lastRuntimeIssue;
    return issue?.source === 'usage_limit' && Number.isFinite(issue.occurredAt) ? issue : null;
}

function hasUsageLimitResumeProof(record: SessionStatusRecord | undefined, issue: SessionRuntimeIssueV1 | null): boolean {
    if (record?.latestTurnStatus !== 'in_progress' || !issue) return false;
    return hasMeaningfulActivityAfterRuntimeIssue({ ...record, lastRuntimeIssue: issue });
}

function hasPendingRequest(record: SessionStatusRecord): boolean {
    const flags = 'agentState' in record ? derivePendingRequestFlagsFromSession(record) : record;
    return flags.hasPendingPermissionRequests === true || flags.hasPendingUserActionRequests === true;
}

/**
 * Reports session changes that play a sound, each once:
 * - `completed`: an observed turn completes and has no pending user input or approval;
 * - `failed`: a new failure, identified by its runtime issue's occurrence time;
 * - `resumedAfterUsageLimit`: a session blocked by a usage-limit failure starts working again.
 *
 * Unchanged records cost one identity comparison. The first sighting of a session only records its
 * state, so failures that existed when the app started, or when a session was first loaded, are not
 * new; a usage limit seen that way still reports its resume, because limits often outlast an app run.
 */
export function createSessionSoundWatcher(onEvent: (sessionId: string, event: SessionSoundEvent) => void) {
    const observed = new Map<string, ObservedSession>();
    let lastSessions: SessionSoundWatcherState['sessions'] | null = null;
    let lastRenderables: SessionSoundWatcherState['sessionListRenderables'] | null = null;

    const visit = (state: SessionSoundWatcherState, sessionId: string, notify: boolean) => {
        const record = readStatusRecord(state, sessionId);
        const previous = observed.get(sessionId);
        if (previous && previous.record === record) return;

        const failureAt = readFailureAt(record);
        const currentUsageLimitIssue = readUsageLimitIssue(record);
        const usageLimitIssue = currentUsageLimitIssue
            ?? (record?.lastRuntimeIssue ? null : previous?.usageLimitIssue ?? null);
        const usageLimitResumeProven = hasUsageLimitResumeProof(record, usageLimitIssue);
        const previousRecord = previous?.record;
        const isNewCompletion = record?.latestTurnStatus === 'completed'
            && previousRecord?.latestTurnStatus === 'in_progress'
            && (previousRecord.latestTurnId ?? null) === (record.latestTurnId ?? null)
            && !hasPendingRequest(record);
        const isNewFailure = previous !== undefined
            && failureAt !== null
            && (previous.failureAt === null || failureAt > previous.failureAt);
        // The failed status can linger until the new turn's status arrives, so the block being
        // resumed is the one seen before this record, or still on it.
        const blockedAt = usageLimitIssue?.occurredAt ?? null;
        const isUsageLimitResume = previous !== undefined
            && blockedAt !== null
            && !previous.usageLimitResumeProven
            && usageLimitResumeProven
            && previous.resumedFromUsageLimitAt !== blockedAt;

        observed.set(sessionId, {
            record,
            failureAt: failureAt === null ? previous?.failureAt ?? null : Math.max(failureAt, previous?.failureAt ?? failureAt),
            usageLimitIssue: isUsageLimitResume ? null : usageLimitIssue,
            usageLimitResumeProven,
            resumedFromUsageLimitAt: isUsageLimitResume ? blockedAt : previous?.resumedFromUsageLimitAt ?? null,
        });
        if (!notify) return;
        if (isNewCompletion) onEvent(sessionId, 'completed');
        if (isNewFailure) onEvent(sessionId, 'failed');
        if (isUsageLimitResume) onEvent(sessionId, 'resumedAfterUsageLimit');
    };

    return {
        observe(state: SessionSoundWatcherState, notify: boolean): void {
            if (state.sessions === lastSessions && state.sessionListRenderables === lastRenderables) return;
            lastSessions = state.sessions;
            lastRenderables = state.sessionListRenderables;

            const present = new Set<string>();
            for (const sessionId in state.sessions) {
                present.add(sessionId);
                visit(state, sessionId, notify);
            }
            for (const sessionId in state.sessionListRenderables) {
                if (present.has(sessionId)) continue;
                present.add(sessionId);
                visit(state, sessionId, notify);
            }
            if (observed.size > present.size) {
                for (const sessionId of observed.keys()) {
                    if (!present.has(sessionId)) observed.delete(sessionId);
                }
            }
        },
    };
}
