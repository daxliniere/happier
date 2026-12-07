export type NextUserMessageAnchor = Readonly<{
    kind: string;
    sourceIndex: number;
}>;

/**
 * The nearest loaded user turn strictly above the first visible row, as a source index.
 * A user turn that is itself the first visible row is skipped: "next" means the one before it.
 * Returns null when no loaded user turn sits above the viewport.
 */
export function resolveNextUserMessageSourceIndex(params: Readonly<{
    anchors: readonly NextUserMessageAnchor[];
    firstVisibleSourceIndex: number;
}>): number | null {
    let best: number | null = null;
    for (const anchor of params.anchors) {
        if (anchor.kind !== 'user-turn') continue;
        if (anchor.sourceIndex >= params.firstVisibleSourceIndex) continue;
        if (best === null || anchor.sourceIndex > best) best = anchor.sourceIndex;
    }
    return best;
}
