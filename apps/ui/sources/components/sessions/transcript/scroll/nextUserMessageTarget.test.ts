import { describe, expect, it } from 'vitest';

import { resolveViewportTopSeq } from './nextUserMessageTarget';

type Row = Readonly<{ seq: number | null }>;
const seqOf = (row: Row) => row.seq;

const chronological: readonly Row[] = [
    { seq: 1 },
    { seq: 2 },
    { seq: 3 },
    { seq: 4 },
    { seq: 5 },
    { seq: 6 },
];

describe('resolveViewportTopSeq', () => {
    it('reads the visually top row of an oldest-first list from the low end of the window', () => {
        expect(resolveViewportTopSeq({
            rows: chronological,
            visibleRange: { startIndex: 3, endIndex: 5 },
            orientation: 'standard',
            seqOf,
        })).toBe(4);
    });

    it('reads the visually top row of an inverted (newest-first) list from the high end', () => {
        expect(resolveViewportTopSeq({
            rows: [...chronological].reverse(),
            visibleRange: { startIndex: 0, endIndex: 2 },
            orientation: 'inverted',
            seqOf,
        })).toBe(4);
    });

    it('steps past a top row that has no sequence number, such as a gap row', () => {
        expect(resolveViewportTopSeq({
            rows: [{ seq: null }, ...chronological],
            visibleRange: { startIndex: 0, endIndex: 2 },
            orientation: 'standard',
            seqOf,
        })).toBe(1);
    });
});
