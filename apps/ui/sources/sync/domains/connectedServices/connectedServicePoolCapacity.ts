import { clampQuotaPct } from './deriveQuotaUtilizationPct';

export type PoolMemberCapacity = Readonly<{
    /** The member's own headline remaining percent. */
    remainingPct: number;
    windows: ReadonlyArray<Readonly<{ id: string; remainingPct: number }>>;
}>;

function average(values: ReadonlyArray<number>): number {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * What a pool has left: the average of its members. A member that has spent any of its windows
 * cannot serve a request, so it counts as empty in every window; its other allowances are not
 * available to the pool. A window only some members report is averaged over those members.
 * Callers pass only members with a usage reading, and at least one of them.
 */
export function resolveConnectedServicePoolCapacity(members: ReadonlyArray<PoolMemberCapacity>): PoolMemberCapacity {
    const usable = members.map((member) => ({
        member,
        // Only a real zero is spent; a sliver that rounds to 0 can still serve a request.
        spent: member.remainingPct <= 0 || member.windows.some((window) => window.remainingPct <= 0),
    }));
    const windowIds = [...new Set(members.flatMap((member) => member.windows.map((window) => window.id)))];
    return {
        remainingPct: average(usable.map(({ member, spent }) => spent ? 0 : clampQuotaPct(member.remainingPct))),
        windows: windowIds.map((id) => ({
            id,
            remainingPct: average(usable.flatMap(({ member, spent }) => {
                if (spent) return [0];
                const window = member.windows.find((candidate) => candidate.id === id);
                return window ? [clampQuotaPct(window.remainingPct)] : [];
            })),
        })),
    };
}
