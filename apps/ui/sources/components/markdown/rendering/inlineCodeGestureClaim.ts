/**
 * A double click on inline code also selects a word, which would raise the transcript Quote bubble
 * on top of the inline code menu. While a gesture may open (or has opened) that menu it holds the
 * claim, the bubble stays hidden, and the menu carries the Quote action itself.
 */
let claimedBy: number | null = null;
const listeners = new Set<() => void>();

function set(next: number | null): void {
    if (claimedBy === next) return;
    claimedBy = next;
    listeners.forEach((listener) => listener());
}

export function claimInlineCodeGesture(gesture: number): void {
    set(gesture);
}

/** A stale release from an earlier gesture never drops a newer claim. */
export function releaseInlineCodeGesture(gesture: number): void {
    if (claimedBy === gesture) set(null);
}

export function isInlineCodeGestureClaimed(): boolean {
    return claimedBy !== null;
}

export function subscribeInlineCodeGestureClaim(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
