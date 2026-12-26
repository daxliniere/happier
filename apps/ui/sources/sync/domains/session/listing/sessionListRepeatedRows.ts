import type { SessionListIndexItem } from './sessionListIndex';
import { normalizeSessionListKeyParts } from './sessionListKeyNormalization';

type HeaderItem = Extract<SessionListIndexItem, { type: 'header' }>;
type SessionItem = Extract<SessionListIndexItem, { type: 'session' }>;
type ActivitySection = 'active' | 'inactive';

type ProjectBlock = Readonly<{
    section: ActivitySection;
    projectGroupKey: string;
    /** First index after the project header. */
    start: number;
    /** Exclusive: the next header that is not one of the project's folders, or the end of the list. */
    end: number;
}>;

export function collectSessionListIndexSessionKeys(
    ...lists: ReadonlyArray<ReadonlyArray<SessionListIndexItem>>
): ReadonlySet<string> {
    const keys = new Set<string>();
    for (const items of lists) {
        for (const item of items) {
            if (item.type !== 'session') continue;
            const key = normalizeSessionListKeyParts(item.serverId, item.sessionId).sessionKey;
            if (key) keys.add(key);
        }
    }
    return keys;
}

/** Keeps every session in its own group, marking the ones a band (pinned, attention, working) also shows. */
export function markPlacedSessionListIndexRows(
    items: ReadonlyArray<SessionListIndexItem>,
    placedSessionKeys: ReadonlySet<string>,
    pinnedSessionKeys: ReadonlyArray<string>,
): SessionListIndexItem[] {
    const pinned = new Set(pinnedSessionKeys);
    return items.map((item) => {
        if (item.type !== 'session') return item;
        const key = normalizeSessionListKeyParts(item.serverId, item.sessionId).sessionKey;
        if (!key || !placedSessionKeys.has(key)) return item;
        return { ...item, repeat: 'placed' as const, ...(pinned.has(key) ? { pinned: true } : {}) };
    });
}

function collectProjectBlocks(items: ReadonlyArray<SessionListIndexItem>): ProjectBlock[] {
    const blocks: ProjectBlock[] = [];
    for (let index = 0; index < items.length; index += 1) {
        const header = items[index];
        if (header.type !== 'header' || header.headerKind !== 'project' || !header.groupKey) continue;
        if (header.section !== 'active' && header.section !== 'inactive') continue;
        let end = index + 1;
        while (end < items.length) {
            const item = items[end];
            if (item.type === 'header' && item.headerKind !== 'folder') break;
            end += 1;
        }
        blocks.push({ section: header.section, projectGroupKey: header.groupKey, start: index + 1, end });
        index = end - 1;
    }
    return blocks;
}

function resolveFolderSubtreeEnd(items: ReadonlyArray<SessionListIndexItem>, folderIndex: number): number {
    const folderDepth = (items[folderIndex] as HeaderItem).folderDepth ?? 0;
    let end = folderIndex + 1;
    while (end < items.length && (items[end].folderDepth ?? 0) > folderDepth) end += 1;
    return end;
}

/** Where a group's repeated rows go: beside the group's own rows, active sessions always first. */
function resolveInsertionIndex(
    rows: ReadonlyArray<SessionListIndexItem>,
    groupKey: string | undefined,
    section: ActivitySection,
): number | null {
    let first = -1;
    let last = -1;
    let folderIndex = -1;
    rows.forEach((item, index) => {
        if (item.groupKey !== groupKey) return;
        if (item.type === 'header') {
            folderIndex = index;
            return;
        }
        if (first < 0) first = index;
        last = index;
    });
    if (first >= 0) return section === 'active' ? last + 1 : first;
    return folderIndex >= 0 ? resolveFolderSubtreeEnd(rows, folderIndex) : null;
}

function mergeProjectRows(
    block: ProjectBlock,
    ownRows: ReadonlyArray<SessionListIndexItem>,
    otherRows: ReadonlyArray<SessionListIndexItem>,
): SessionListIndexItem[] {
    const repeatsByGroupKey = new Map<string | undefined, SessionItem[]>();
    for (const item of otherRows) {
        if (item.type !== 'session') continue;
        const repeats = repeatsByGroupKey.get(item.groupKey) ?? [];
        repeats.push({ ...item, section: block.section, repeat: 'otherSection' });
        repeatsByGroupKey.set(item.groupKey, repeats);
    }

    const merged = [...ownRows];
    for (const [groupKey, repeats] of repeatsByGroupKey) {
        const insertionIndex = resolveInsertionIndex(merged, groupKey, block.section);
        if (insertionIndex !== null) {
            merged.splice(insertionIndex, 0, ...repeats);
            continue;
        }
        // This section shows no row or heading for the group, so its sessions sit directly under the project.
        const projectIndex = resolveInsertionIndex(merged, block.projectGroupKey, block.section) ?? merged.length;
        merged.splice(projectIndex, 0, ...repeats.map((item): SessionItem => (item.groupKey === block.projectGroupKey ? item : {
            ...item,
            groupKey: block.projectGroupKey,
            groupKind: 'project',
            folderId: null,
            folderDepth: 0,
        })));
    }
    return merged;
}

/**
 * Lists every session of a project under both of its headers when the Active and Inactive sections each have one.
 * A project with a header in only one section already lists everything it has there, so it gains no second header.
 */
export function mirrorSessionListIndexProjectSections(
    items: ReadonlyArray<SessionListIndexItem>,
): ReadonlyArray<SessionListIndexItem> {
    const blocks = collectProjectBlocks(items);
    const blockByKey = new Map(blocks.map((block) => [`${block.section}:${block.projectGroupKey}`, block]));

    const out: SessionListIndexItem[] = [];
    let cursor = 0;
    for (const block of blocks) {
        const other = blockByKey.get(`${block.section === 'active' ? 'inactive' : 'active'}:${block.projectGroupKey}`);
        if (!other) continue;
        out.push(...items.slice(cursor, block.start));
        out.push(...mergeProjectRows(block, items.slice(block.start, block.end), items.slice(other.start, other.end)));
        cursor = block.end;
    }
    if (cursor === 0) return items;
    out.push(...items.slice(cursor));
    return out;
}
