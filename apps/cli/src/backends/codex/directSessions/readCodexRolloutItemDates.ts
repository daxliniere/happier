import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

import { readCodexRolloutHistoryLineage } from '../localControl/readCodexRolloutHistoryLineage';
import { readCodexSessionMetaFromRollout } from '../localControl/rolloutDiscovery';
import { normalizeCodexVendorResumeId, parseCodexRolloutFilename } from '../utils/codexSessionFiles';
import { collectCodexSessionRolloutFiles } from './collectCodexSessionRolloutFiles';

/** The native pager selects the messages and their order. Consult the original completion
 * events only for dates missing from its SQLite projection on copied continuations. */
export async function readCodexRolloutItemDates(
  home: string,
  threadId: string,
  missing: Set<string>,
): Promise<Map<string, number>> {
  const dates = new Map<string, number>();
  const initial = await collectCodexSessionRolloutFiles({ codexHome: home, remoteSessionId: threadId });
  const pending = initial.map(({ filePath }) => ({ filePath, owner: threadId, end: Infinity }));
  const visited = new Map<string, number>();
  for (const { filePath, owner, end } of pending) {
    if ((visited.get(filePath) ?? 0) >= end) continue;
    visited.set(filePath, end);
    const meta = await readCodexSessionMetaFromRollout(filePath);
    if (meta?.id !== owner) continue;
    const lineage = readCodexRolloutHistoryLineage(meta);
    if (lineage.kind === 'inherited') {
      const parent = normalizeCodexVendorResumeId(meta.forked_from_id) ?? owner;
      const candidates = await collectCodexSessionRolloutFiles({ codexHome: home, remoteSessionId: parent });
      const base = candidates.filter(file => {
        const name = parseCodexRolloutFilename(file.filePath);
        return (name?.turnId ?? name?.sessionId) === lineage.baseRolloutId;
      });
      if (base.length === 1) pending.push({ filePath: base[0]!.filePath, owner: parent, end: lineage.endByteOffset });
    }
    const input = createReadStream(filePath, { encoding: 'utf8', end: Number.isFinite(end) ? end - 1 : undefined });
    const lines = createInterface({ input, crlfDelay: Infinity });
    try {
      for await (const line of lines) {
        if (!line.includes('item_completed')) continue;
        let record;
        try { record = JSON.parse(line); } catch { continue; }
        const event = record?.payload;
        if (record?.type !== 'event_msg' || event?.type !== 'item_completed' || event.thread_id !== owner) continue;
        const key = JSON.stringify([event.turn_id, event.item?.id]);
        if (!missing.has(key)) continue;
        const date = Date.parse(record.timestamp);
        if (!Number.isSafeInteger(date) || date <= 0) continue;
        dates.set(key, date);
        missing.delete(key);
        if (missing.size === 0) return dates;
      }
    } finally {
      lines.close();
      input.destroy();
    }
  }
  return dates;
}
