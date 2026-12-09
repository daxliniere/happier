import type { TranscriptListOrientation } from '@/components/sessions/transcript/listOrientation';

/**
 * Sequence number of the row at the VISUAL top of the viewport. `rows` is the list the renderer
 * was given (the space its visible indices count in): inverted lists hold newest-first rows, so
 * their visual top is the high end of the window. A row without a sequence number (a gap or
 * divider row) is stepped past toward newer rows.
 */
export function resolveViewportTopSeq<Row>(params: Readonly<{
    rows: readonly Row[];
    visibleRange: Readonly<{ startIndex: number; endIndex: number }>;
    orientation: TranscriptListOrientation;
    seqOf: (row: Row) => number | null;
}>): number | null {
    const { startIndex, endIndex } = params.visibleRange;
    const inverted = params.orientation === 'inverted';
    const towardNewer = inverted ? -1 : 1;
    let index = Math.trunc(inverted ? Math.max(startIndex, endIndex) : Math.min(startIndex, endIndex));
    for (; index >= 0 && index < params.rows.length; index += towardNewer) {
        const seq = params.seqOf(params.rows[index] as Row);
        if (seq !== null) return seq;
    }
    return null;
}

/** The newest loaded user message strictly older than `beforeSeq`, whatever order `rows` is in. */
export function resolvePreviousUserMessageSeq<Row>(params: Readonly<{
    rows: readonly Row[];
    beforeSeq: number;
    userSeqOf: (row: Row) => number | null;
}>): number | null {
    let best: number | null = null;
    for (const row of params.rows) {
        const seq = params.userSeqOf(row);
        if (seq === null || seq >= params.beforeSeq) continue;
        if (best === null || seq > best) best = seq;
    }
    return best;
}
