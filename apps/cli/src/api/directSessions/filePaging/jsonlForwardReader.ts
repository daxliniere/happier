import { open, stat } from 'node:fs/promises';

import { tryParseJsonlLine } from './jsonlParse';
import type { JsonlParsedLine } from './jsonlBackwardPager';
import { assertJsonlReadProgress, resolveJsonlReadBudget } from './jsonlReadBudget';

export async function readJsonlFileForward(params: Readonly<{
  filePath: string;
  offsetBytes: number;
  maxBytes: number;
  maxItems: number;
  chunkBytes?: number;
  maxOversizeLineBytes?: number;
}>): Promise<Readonly<{
  items: readonly JsonlParsedLine[];
  nextOffsetBytes: number;
  truncated: boolean;
  reachedEnd: boolean;
  hitPageLimit: boolean;
}>> {
  const { maxBytes, maxItems, chunkBytes, maxOversizeLineBytes } = resolveJsonlReadBudget(params);

  let fileSize = 0;
  try {
    const s = await stat(params.filePath);
    fileSize = s.size;
  } catch {
    return { items: [], nextOffsetBytes: 0, truncated: true, reachedEnd: true, hitPageLimit: false };
  }

  const offsetBytes = Math.max(0, Math.trunc(params.offsetBytes));
  if (offsetBytes > fileSize) {
    return { items: [], nextOffsetBytes: 0, truncated: true, reachedEnd: true, hitPageLimit: false };
  }

  const fh = await open(params.filePath, 'r');
  const items: JsonlParsedLine[] = [];
  let bytesReadTotal = 0;

  // Carry bytes (after the last newline encountered so far). A record spanning many chunks is
  // kept as parts and joined once, so a large record costs linear rather than quadratic time.
  let carryParts: Buffer[] = [];
  let carryLength = 0;
  let carryStartOffset = offsetBytes;
  let nextReadOffset = offsetBytes;

  try {
    while (nextReadOffset < fileSize && items.length < maxItems) {
      const remainingBytes = maxBytes - bytesReadTotal;
      const canContinueOversizeFirstLine =
        remainingBytes <= 0 &&
        items.length === 0 &&
        carryLength > 0 &&
        carryLength < maxOversizeLineBytes;
      if (remainingBytes <= 0 && !canContinueOversizeFirstLine) break;

      const oversizeRemainingBytes = maxOversizeLineBytes - carryLength;
      const readBudget = canContinueOversizeFirstLine ? oversizeRemainingBytes : remainingBytes;
      const readSize = Math.min(chunkBytes, fileSize - nextReadOffset, readBudget);
      if (readSize <= 0) break;

      const buffer = Buffer.allocUnsafe(readSize);
      const res = await fh.read(buffer, 0, readSize, nextReadOffset);
      // The file shrank after its size was read; the caller has to revalidate its position.
      if (res.bytesRead === 0) {
        return { items: [], nextOffsetBytes: 0, truncated: true, reachedEnd: true, hitPageLimit: false };
      }
      const chunk = buffer.subarray(0, res.bytesRead);
      bytesReadTotal += chunk.length;
      nextReadOffset += chunk.length;

      if (chunk.indexOf(0x0a) === -1) {
        carryParts.push(chunk);
        carryLength += chunk.length;
        continue;
      }

      const combinedStartOffset = carryStartOffset;
      const combined = carryLength > 0 ? Buffer.concat([...carryParts, chunk]) : chunk;

      let lineStartIndex = 0;
      // Carried bytes hold no newline, so the search starts at the new chunk.
      for (
        let i = combined.indexOf(0x0a, carryLength); // '\n'
        i >= 0 && items.length < maxItems;
        i = combined.indexOf(0x0a, i + 1)
      ) {
        const line = combined.slice(lineStartIndex, i);
        const parsed = tryParseJsonlLine(line);
        if (parsed !== null) {
          const startOffsetAbs = combinedStartOffset + lineStartIndex;
          const endOffsetAbs = combinedStartOffset + i;
          items.push({ value: parsed, startOffsetBytes: startOffsetAbs, endOffsetBytes: endOffsetAbs });
        }

        lineStartIndex = i + 1;
      }

      const rest = combined.subarray(lineStartIndex);
      carryParts = [rest];
      carryLength = rest.length;
      carryStartOffset = combinedStartOffset + lineStartIndex;
    }

    // Best-effort: parse a trailing line without newline if it appears valid.
    // This helps for completed transcripts that don't end in \n.
    if (items.length < maxItems && nextReadOffset >= fileSize && carryLength > 0) {
      const carry = Buffer.concat(carryParts);
      const parsed = tryParseJsonlLine(carry);
      if (parsed !== null) {
        items.push({ value: parsed, startOffsetBytes: carryStartOffset, endOffsetBytes: carryStartOffset + carry.length });
        carryLength = 0;
        carryStartOffset = fileSize;
      }
    }
  } finally {
    await fh.close();
  }

  const reachedEnd = carryLength === 0 && nextReadOffset >= fileSize;
  assertJsonlReadProgress({ consumedBytes: carryStartOffset - offsetBytes, remainingSourceBytes: fileSize - nextReadOffset,
    pendingLineBytes: carryLength, maxLineBytes: maxOversizeLineBytes, direction: 'forward', offsetBytes });
  // An incomplete terminal line alone is not a backlog: retain its start until the writer completes it.
  const hitPageLimit = !reachedEnd && (items.length >= maxItems || nextReadOffset < fileSize);
  return { items, nextOffsetBytes: carryStartOffset, truncated: false, reachedEnd, hitPageLimit };
}
