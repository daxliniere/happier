import { describe, expect, it } from 'vitest';

import { resolvePreviousUserMessageSeq, resolveViewportTopSeq } from './nextUserMessageTarget';

type Row = Readonly<{ seq: number | null; user?: boolean }>;
const seqOf = (row: Row) => row.seq;
const userSeqOf = (row: Row) => (row.user ? row.seq : null);

const chronological: readonly Row[] = [
    { seq: 1, user: true },
    { seq: 2 },
    { seq: 3, user: true },
    { seq: 4 },
    { seq: 5, user: true },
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

describe('resolvePreviousUserMessageSeq', () => {
    it('finds the newest user message strictly before the given position', () => {
        expect(resolvePreviousUserMessageSeq({ rows: chronological, beforeSeq: 5, userSeqOf })).toBe(3);
    });

    it('does not depend on the order of the rows', () => {
        expect(resolvePreviousUserMessageSeq({
            rows: [...chronological].reverse(),
            beforeSeq: 6,
            userSeqOf,
        })).toBe(5);
    });

    it('returns null when no older user message is loaded', () => {
        expect(resolvePreviousUserMessageSeq({ rows: chronological, beforeSeq: 1, userSeqOf })).toBeNull();
    });
});
