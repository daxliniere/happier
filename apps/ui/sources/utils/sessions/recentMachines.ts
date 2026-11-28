import * as React from 'react';

import { storage } from '@/sync/domains/state/storage';
import type { Machine } from '@/sync/domains/state/storageTypes';
import type { Session } from '@/sync/domains/state/storageTypes';
import {
    readDisplayMachineIdForSession,
    resolveDisplayMachineIdForSessionFromState,
    type SessionMachineTargetState,
} from '@/sync/ops/sessionMachineTarget';

export function getRecentMachinesFromSessions(params: {
    machines: Machine[];
    sessions: Array<Session | string> | null | undefined;
}): Machine[] {
    if (!params.sessions || params.machines.length === 0) return [];

    const byId = new Map(params.machines.map((m) => [m.id, m] as const));
    const seen = new Set<string>();
    const machinesWithTimestamp: Array<{ machine: Machine; timestamp: number }> = [];

    params.sessions.forEach((item) => {
        if (typeof item === 'string') return;
        const machineId = readDisplayMachineIdForSession({
            sessionId: item.id,
            metadata: item.metadata ?? null,
        });
        if (!machineId || seen.has(machineId)) return;
        const machine = byId.get(machineId);
        if (!machine) return;
        seen.add(machineId);
        machinesWithTimestamp.push({
            machine,
            timestamp: item.updatedAt || item.createdAt,
        });
    });

    return machinesWithTimestamp
        .sort((a, b) => b.timestamp - a.timestamp)
        .map((item) => item.machine);
}

/**
 * Tri-state resolution of the machine (among `candidateMachineIds`) that ran the most recently active
 * session, of any agent:
 *
 * - `resolved`: the newest hydrated session that maps to a candidate machine. Every newer session is
 *   hydrated, so no still-loading session can displace the answer.
 * - `pending`: a session newer than any resolved answer is not hydrated yet (`metadata == null`), so the
 *   answer could still change. Callers must not commit an automatic default while pending.
 * - `none`: every session is hydrated and none maps to a candidate machine (or there are no sessions).
 *
 * Sessions are walked in `updatedAt` order so the scan can stop at the first confident answer.
 */
export type MostRecentSessionMachineResolution =
    | Readonly<{ status: 'pending' }>
    | Readonly<{ status: 'resolved'; machineId: string }>
    | Readonly<{ status: 'none' }>;

const PENDING_RESOLUTION: MostRecentSessionMachineResolution = { status: 'pending' };
const NONE_RESOLUTION: MostRecentSessionMachineResolution = { status: 'none' };

export function resolveMostRecentSessionMachineResolutionFromState(params: Readonly<{
    state: SessionMachineTargetState;
    candidateMachineIds: readonly string[];
}>): MostRecentSessionMachineResolution {
    const sessions = params.state.sessions;
    if (!sessions || params.candidateMachineIds.length === 0) return NONE_RESOLUTION;

    const candidates = new Set(params.candidateMachineIds);
    const entries = Object.entries(sessions)
        .filter((entry): entry is [string, NonNullable<(typeof entry)[1]>] => entry[1] != null)
        .sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
    if (entries.length === 0) return NONE_RESOLUTION;

    for (const [sessionId, session] of entries) {
        if (session.metadata == null) return PENDING_RESOLUTION;
        const machineId = resolveDisplayMachineIdForSessionFromState({
            state: params.state,
            sessionId,
            metadata: session.metadata,
        });
        if (machineId && candidates.has(machineId)) {
            return { status: 'resolved', machineId };
        }
    }
    return NONE_RESOLUTION;
}

/**
 * Subscribes to the tri-state most-recent-session machine resolution. Returns a cached object identity
 * and recomputes only when the session or machine records change, so unrelated store updates do not
 * re-render the caller. `candidateMachineIds` must be identity-stable (memoized) at the caller.
 */
export function useMostRecentSessionMachineResolution(candidateMachineIds: readonly string[]): MostRecentSessionMachineResolution {
    const cacheRef = React.useRef<{
        sessions: unknown;
        machines: unknown;
        candidateMachineIds: readonly string[];
        result: MostRecentSessionMachineResolution;
    } | null>(null);
    return storage((state) => {
        if (!state.isDataReady) return PENDING_RESOLUTION;
        const cached = cacheRef.current;
        if (
            cached
            && cached.sessions === state.sessions
            && cached.machines === state.machines
            && cached.candidateMachineIds === candidateMachineIds
        ) {
            return cached.result;
        }
        const result = resolveMostRecentSessionMachineResolutionFromState({
            state: state as SessionMachineTargetState,
            candidateMachineIds,
        });
        cacheRef.current = { sessions: state.sessions, machines: state.machines, candidateMachineIds, result };
        return result;
    });
}
