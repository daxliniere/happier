import type { SessionListViewItem } from '@/sync/domains/state/storage';
import { getSessionStatus } from '@/utils/sessions/sessionUtils';
import { deriveSessionListRowAttention } from './row/buildSessionListRowModel';

const SECTION_HEADER_KINDS = new Set(['active', 'inactive', 'pinned']);

function readFolderId(item: Extract<SessionListViewItem, { type: 'header' }> | Extract<SessionListViewItem, { type: 'session' }>): string | null {
    const value = item.folderId;
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function readParentFolderId(item: Extract<SessionListViewItem, { type: 'header' }>): string | null {
    const value = item.parentFolderId;
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Project headers are emitted once per section (Active, Inactive) with the same group key, so a project's collapse
 * state is stored per section: `<groupKey>@<section>`. A collapse stored before that split, under the bare group key,
 * still applies to every section until the header is toggled again.
 */
export function resolveProjectCollapseKey(groupKey: string, section: string | null | undefined): string {
    return section ? `${groupKey}@${section}` : groupKey;
}

export function isProjectGroupCollapsed(
    keys: Readonly<Record<string, boolean>> | null | undefined,
    groupKey: string,
    section: string | null | undefined,
): boolean {
    if (!keys) return false;
    const scoped = keys[resolveProjectCollapseKey(groupKey, section)];
    return scoped ?? Boolean(keys[groupKey]);
}

export function countCollapsedSessionListGroups(keys: Readonly<Record<string, boolean>> | null | undefined): number {
    if (!keys) return 0;
    let groups = 0;
    for (const value of Object.values(keys)) {
        if (value === true) groups += 1;
    }
    return groups;
}

export function filterCollapsedSessionListItems(
    items: ReadonlyArray<SessionListViewItem>,
    collapsedGroupKeysV1: Readonly<Record<string, boolean> | null | undefined>,
): SessionListViewItem[] {
    if (items.length === 0) {
        return items as SessionListViewItem[];
    }

    const keys = collapsedGroupKeysV1 ?? {};
    if (Object.keys(keys).length === 0) {
        return items as SessionListViewItem[];
    }

    let result: SessionListViewItem[] | undefined;
    let skipUntilNextSection = false;
    const collapsedFolderIds = new Set<string>();
    // Sessions hidden under each collapsed header, keyed by that header's collapse key, so it can show a count.
    const hiddenCounts = new Map<string, number>();
    const hiddenAttention = new Map<string, { failed: boolean; warning: boolean }>();
    const nowMs = Date.now();
    const bump = (key: string, hidden: Extract<SessionListViewItem, { type: 'session' }>, counted = true) => {
        if (counted) hiddenCounts.set(key, (hiddenCounts.get(key) ?? 0) + 1);
        // Only red (failed) and yellow (needs permission or an answer) are surfaced on a collapsed heading.
        const attention = deriveSessionListRowAttention({
            session: hidden.session,
            state: {},
            sessionState: getSessionStatus(hidden.session, nowMs).state,
            backgroundWorkAttentionMode: undefined,
        }).attentionState;
        const failed = attention === 'failed';
        const warning = attention === 'permission_required' || attention === 'action_required';
        if (!failed && !warning) return;
        const current = hiddenAttention.get(key) ?? { failed: false, warning: false };
        hiddenAttention.set(key, { failed: current.failed || failed, warning: current.warning || warning });
    };
    let sectionKey = '';
    const folderKeyById = new Map<string, string>();
    const folderParentById = new Map<string, string | null>();

    const ensureResult = (index: number): SessionListViewItem[] => {
        if (result !== undefined) return result;
        result = items.slice(0, index) as SessionListViewItem[];
        return result;
    };

    for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        if (item.type === 'header') {
            const kind = item.headerKind ?? '';
            const isSection = SECTION_HEADER_KINDS.has(kind);

            if (isSection) {
                skipUntilNextSection = false;
                collapsedFolderIds.clear();
                const collapseKey = item.groupKey || `${kind}:${item.serverId ?? 'local'}`;
                sectionKey = collapseKey;
                if (keys[collapseKey]) {
                    ensureResult(index).push(item);
                    skipUntilNextSection = true;
                } else if (result !== undefined) {
                    result.push(item);
                }
                continue;
            }

            if (skipUntilNextSection) {
                ensureResult(index);
                continue;
            }
            if (kind === 'folder') {
                const folderId = readFolderId(item);
                const parentFolderId = readParentFolderId(item);
                if (folderId) {
                    folderKeyById.set(folderId, item.groupKey ?? '');
                    folderParentById.set(folderId, parentFolderId);
                    if (parentFolderId && collapsedFolderIds.has(parentFolderId)) {
                        collapsedFolderIds.add(folderId);
                        ensureResult(index);
                        continue;
                    }
                    const collapseKey = item.groupKey ?? '';
                    if (collapseKey && keys[collapseKey]) {
                        collapsedFolderIds.add(folderId);
                    }
                }
            }
            if (result !== undefined) result.push(item);
            continue;
        }

        if (skipUntilNextSection) {
            ensureResult(index);
            // A section heading counts its own sessions, not the ones repeated from the other section,
            // but its dots still reflect every row it hides.
            bump(sectionKey, item, item.repeat !== 'otherSection');
            continue;
        }

        const groupKey = item.groupKey ?? '';
        const folderId = readFolderId(item);
        const isProjectRow = item.groupKind === 'project';
        const groupCollapsed = Boolean(groupKey) && (isProjectRow
            ? isProjectGroupCollapsed(keys, groupKey, item.section)
            : Boolean(keys[groupKey]));
        if ((folderId && collapsedFolderIds.has(folderId)) || groupCollapsed) {
            ensureResult(index);
            if (folderId && collapsedFolderIds.has(folderId)) {
                // Count it for every collapsed folder above it, so a parent folder includes its subfolders.
                for (let id: string | null = folderId; id; id = folderParentById.get(id) ?? null) {
                    const key = folderKeyById.get(id);
                    if (key && keys[key]) bump(key, item);
                }
            } else {
                bump(isProjectRow ? resolveProjectCollapseKey(groupKey, item.section) : groupKey, item);
            }
            continue;
        }
        if (result !== undefined) result.push(item);
    }

    if (result === undefined) return items as SessionListViewItem[];
    return result.map((item) => {
        if (item.type !== 'header') return item;
        const isProject = item.headerKind === 'project' && Boolean(item.groupKey);
        const key = isProject
            ? resolveProjectCollapseKey(item.groupKey!, item.section)
            : item.groupKey || `${item.headerKind ?? ''}:${item.serverId ?? 'local'}`;
        const collapsed = isProject ? isProjectGroupCollapsed(keys, item.groupKey!, item.section) : Boolean(keys[key]);
        if (!collapsed) return item;
        const collapsedSessionCount = hiddenCounts.get(key) ?? 0;
        const attention = hiddenAttention.get(key);
        const collapsedHasFailed = attention?.failed === true;
        const collapsedHasWarning = attention?.warning === true;
        return item.collapsedSessionCount === collapsedSessionCount
            && Boolean(item.collapsedHasFailed) === collapsedHasFailed
            && Boolean(item.collapsedHasWarning) === collapsedHasWarning
            ? item
            : { ...item, collapsedSessionCount, collapsedHasFailed, collapsedHasWarning };
    });
}
