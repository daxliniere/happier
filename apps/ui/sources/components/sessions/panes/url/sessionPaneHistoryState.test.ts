import { beforeEach, describe, expect, it, vi } from 'vitest';

function installWindow(href: string) {
    const listeners = new Map<string, Set<(event: { type: string }) => void>>();
    const windowStub = {
        location: { href },
        history: {
            state: null as unknown,
            pushState: vi.fn(),
            replaceState: vi.fn((state: unknown) => {
                windowStub.history.state = state;
            }),
        },
        addEventListener(type: string, listener: (event: { type: string }) => void) {
            const existing = listeners.get(type) ?? new Set<(event: { type: string }) => void>();
            existing.add(listener);
            listeners.set(type, existing);
        },
        removeEventListener(type: string, listener: (event: { type: string }) => void) {
            listeners.get(type)?.delete(listener);
        },
        dispatchEvent(event: { type: string }) {
            for (const listener of listeners.get(event.type) ?? []) {
                listener(event);
            }
            return true;
        },
    };

    Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: windowStub,
    });

    return windowStub;
}

describe('sessionPaneHistoryState', () => {
    beforeEach(() => {
        vi.resetModules();
        delete (globalThis as { window?: unknown }).window;
    });

    it('records a traversal once, for the entry it landed on', async () => {
        const windowStub = installWindow('http://localhost:19364/session/history-popstate?details=file&path=a.ts');
        windowStub.history.state = { id: 'one' };

        const { primeSessionPaneHistoryTraversalTracking, consumeSessionPaneHistoryTraversalForCurrentLocation } = await import('./sessionPaneHistoryState');
        primeSessionPaneHistoryTraversalTracking();
        windowStub.dispatchEvent({ type: 'popstate' });

        // The router may rewrite the query of the entry it landed on.
        windowStub.location.href = 'http://localhost:19364/session/history-popstate';
        expect(consumeSessionPaneHistoryTraversalForCurrentLocation()).toBe(true);
        expect(consumeSessionPaneHistoryTraversalForCurrentLocation()).toBe(false);
    });

    it('does not treat a new entry for the same address as a traversal', async () => {
        const windowStub = installWindow('http://localhost:19364/session/history-pane');
        windowStub.history.state = { id: 'one' };

        const { primeSessionPaneHistoryTraversalTracking, consumeSessionPaneHistoryTraversalForCurrentLocation } = await import('./sessionPaneHistoryState');
        primeSessionPaneHistoryTraversalTracking();
        windowStub.dispatchEvent({ type: 'popstate' });
        windowStub.history.state = { id: 'two' };

        expect(consumeSessionPaneHistoryTraversalForCurrentLocation()).toBe(false);
    });
});
