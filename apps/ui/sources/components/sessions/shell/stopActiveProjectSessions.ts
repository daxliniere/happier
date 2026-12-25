import { executeSessionBulkAction, SESSION_BULK_ACTION_IDS } from '@/components/sessions/actions/sessionBulkActionExecution';
import type {
    SessionBulkActionExecutionContext,
    SessionBulkActionExecutionResult,
    SessionBulkActionTarget,
} from '@/components/sessions/actions/sessionBulkActionTypes';
import { resolveProjectGroupKey } from '@/sync/domains/session/listing/sessionListOrderingStateV1';
import type { SessionListViewItem } from '@/sync/domains/state/storage';

type SessionListHeaderItem = Extract<SessionListViewItem, { type: 'header' }>;
type SessionListSessionViewItem = Extract<SessionListViewItem, { type: 'session' }>;

/**
 * Sessions under a project's header in the Active section, including those in its folders. The project's Inactive
 * header shares the same group key, so the section is part of the match. Pass the uncollapsed list.
 */
export function listActiveProjectSessionItems(
    items: ReadonlyArray<SessionListViewItem>,
    header: SessionListHeaderItem,
): SessionListSessionViewItem[] {
    const { groupKey } = header;
    if (!groupKey || header.section !== 'active') return [];
    return items.filter((item): item is SessionListSessionViewItem => (
        item.type === 'session' && item.section === 'active' && resolveProjectGroupKey(item.groupKey) === groupKey
    ));
}

/** Asks once for the whole project, then stops each session through the shared bulk stop. */
export async function stopActiveProjectSessions(params: Readonly<{
    targets: ReadonlyArray<SessionBulkActionTarget>;
    context: SessionBulkActionExecutionContext;
    confirmStop: (count: number) => Promise<boolean>;
    reportFailure: (result: SessionBulkActionExecutionResult) => void;
}>): Promise<void> {
    const targets = params.targets.filter((target) => target.active === true && target.canStop === true);
    if (targets.length === 0) return;
    if (!await params.confirmStop(targets.length)) return;
    const result = await executeSessionBulkAction({
        action: { id: SESSION_BULK_ACTION_IDS.stop },
        targets,
        context: params.context,
    });
    if (result.failed.length > 0) params.reportFailure(result);
}
