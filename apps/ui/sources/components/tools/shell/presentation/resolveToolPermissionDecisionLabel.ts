import type { ToolCall } from '@/sync/domains/messages/messageTypes';

export type ToolPermissionOutcome = 'granted' | 'denied';

/**
 * Whether a tool row should say the person decided it. Only a request that was held for the user and answered
 * by them counts: a mode, a rule or an earlier "don't ask again" allowance settles requests with
 * `decidedBy: 'automatic'`, and history written before the field existed has none, so neither is labelled.
 */
export function resolveToolPermissionOutcome(tool: Pick<ToolCall, 'permission'>): ToolPermissionOutcome | null {
    const permission = tool.permission;
    if (!permission || permission.decidedBy !== 'user') return null;
    if (permission.status === 'approved') return 'granted';
    // A Stop the user pressed on a held request is recorded as a denial.
    if (permission.status === 'denied') return 'denied';
    return null;
}
