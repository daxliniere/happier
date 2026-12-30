// Tells a Back/Forward arrival apart from a link or in-app navigation. Pane history entries are never
// added by the app, so on Back/Forward the session's own pane state wins over whatever the entry names.
type HistoryLocation = Readonly<{ pathname: string; search: string; entryId: unknown }>;

let pendingHistoryTraversal: HistoryLocation | null = null;
let historyTraversalListenerInstalled = false;

function readCurrentHistoryLocation(): HistoryLocation | null {
    if (typeof window === 'undefined' || typeof window.location?.href !== 'string') {
        return null;
    }

    try {
        const url = new URL(window.location.href);
        const state = window.history?.state as Readonly<{ id?: unknown }> | null | undefined;
        return { pathname: url.pathname, search: url.search, entryId: state?.id };
    } catch {
        return null;
    }
}

export function primeSessionPaneHistoryTraversalTracking(): void {
    if (historyTraversalListenerInstalled || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
        return;
    }

    window.addEventListener('popstate', () => {
        pendingHistoryTraversal = readCurrentHistoryLocation();
    });
    historyTraversalListenerInstalled = true;
}

export function consumeSessionPaneHistoryTraversalForCurrentLocation(): boolean {
    const current = readCurrentHistoryLocation();
    const pending = pendingHistoryTraversal;
    if (!current || !pending || pending.pathname !== current.pathname) {
        return false;
    }

    // The router's entry id survives it rewriting the query; a later link gets a new id.
    const sameEntry = pending.entryId === undefined && current.entryId === undefined
        ? pending.search === current.search
        : pending.entryId === current.entryId;
    if (!sameEntry) {
        return false;
    }

    pendingHistoryTraversal = null;
    return true;
}
