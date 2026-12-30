import * as React from 'react';
import renderer, { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSessionPaneUrlSync } from './useSessionPaneUrlSync';
import { renderScreen } from '@/dev/testkit';


(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function Harness(props: any) {
    useSessionPaneUrlSync(props);
    return null;
}

function clearSessionPaneTestStorage() {
    const storage = ensureSessionPaneTestStorage();
    storage.clear();
}

type SessionPaneWindowStub = {
    location: { href: string };
    history: {
        state: unknown;
        pushState: (state: unknown, unused: string, url?: string | URL | null) => void;
        replaceState: (state: unknown, unused: string, url?: string | URL | null) => void;
    };
    addEventListener?: (type: string, listener: (event: { type: string }) => void) => void;
    removeEventListener?: (type: string, listener: (event: { type: string }) => void) => void;
    dispatchEvent?: (event: { type: string }) => boolean;
};

function ensureSessionPaneTestStorage() {
    const target = globalThis as typeof globalThis & { sessionStorage?: Storage };
    if (target.sessionStorage) {
        return target.sessionStorage;
    }

    const values = new Map<string, string>();
    const storage = {
        get length() {
            return values.size;
        },
        clear() {
            values.clear();
        },
        getItem(key: string) {
            return values.get(key) ?? null;
        },
        key(index: number) {
            return Array.from(values.keys())[index] ?? null;
        },
        removeItem(key: string) {
            values.delete(key);
        },
        setItem(key: string, value: string) {
            values.set(key, value);
        },
    } satisfies Storage;

    Object.defineProperty(target, 'sessionStorage', {
        configurable: true,
        value: storage,
    });

    return storage;
}

// One stub for the whole file: the history listener is installed once, on the first window seen.
let sharedWindowStub: SessionPaneWindowStub | null = null;

function ensurePaneUrlSyncWindow() {
    if (sharedWindowStub) {
        Object.defineProperty(globalThis, 'window', { configurable: true, value: sharedWindowStub });
        return sharedWindowStub;
    }
    const target = globalThis as typeof globalThis & { window?: unknown };

    const listeners = new Map<string, Set<(event: { type: string }) => void>>();
    const windowStub: SessionPaneWindowStub = {
        location: { href: 'http://localhost:19364/session/test-session?server=http%3A%2F%2Flocalhost%3A53288' },
        history: {
            state: null,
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

    Object.defineProperty(target, 'window', {
        configurable: true,
        value: windowStub,
    });

    sharedWindowStub = windowStub;
    return windowStub;
}

describe('useSessionPaneUrlSync', () => {
    beforeEach(() => {
        ensurePaneUrlSyncWindow();
    });

    it('records pane changes in the URL without adding a browser history entry', async () => {
        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };
        const windowStub = ensurePaneUrlSyncWindow();
        const pushStateMock = vi.spyOn(windowStub.history, 'pushState');
        windowStub.location.href = 'http://localhost:19364/session/test-session?server=http%3A%2F%2Flocalhost%3A53288';

        const closedScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: false, activeTabId: null, tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };
        const openBottomScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: true, activeTabId: 'terminal', tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };

        let tree!: renderer.ReactTestRenderer;
        tree = (await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:test-session"
                    scopeState={closedScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />)).tree;

        expect(pushStateMock).toHaveBeenCalledTimes(0);
        expect(setParams).toHaveBeenCalledTimes(0);

        await act(async () => {
            tree.update(
                <Harness
                    enabled={true}
                    scopeKey="session:test-session"
                    scopeState={openBottomScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />
            );
        });

        expect(pushStateMock).toHaveBeenCalledTimes(0);
        expect(setParams).toHaveBeenCalledWith({
            right: undefined,
            bottom: 'terminal',
            details: undefined,
            path: undefined,
            sha: undefined,
        });
    });

    it('does not push browser history for the first pane-url sync on mount', async () => {
        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };
        const windowStub = ensurePaneUrlSyncWindow();
        const pushStateMock = vi.spyOn(windowStub.history, 'pushState');
        windowStub.location.href = 'http://localhost:19364/session/test-session?server=http%3A%2F%2Flocalhost%3A53288';

        const openBottomScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: true, activeTabId: 'terminal', tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };

        await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:test-session"
                    scopeState={openBottomScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />);

        expect(pushStateMock).toHaveBeenCalledTimes(0);
        expect(setParams).toHaveBeenCalledWith({
            right: undefined,
            bottom: 'terminal',
            details: undefined,
            path: undefined,
            sha: undefined,
        });
    });

    it('does not write stale session pane params into non-session routes', async () => {
        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };
        const windowStub = ensurePaneUrlSyncWindow();
        const pushStateMock = vi.spyOn(windowStub.history, 'pushState');
        windowStub.location.href = 'http://localhost:19364/settings/actions/session.list';

        const closedScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: false, activeTabId: null, tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };
        const fileDetailsScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: false, activeTabId: null, tabState: {} },
            details: {
                isOpen: true,
                activeTabKey: 'file:README.md',
                tabs: [
                    {
                        key: 'file:README.md',
                        kind: 'file',
                        resource: { kind: 'file', path: 'README.md' },
                    },
                ],
            },
        };

        let tree!: renderer.ReactTestRenderer;
        tree = (await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:test-session"
                    scopeState={closedScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />)).tree;

        await act(async () => {
            tree.update(
                <Harness
                    enabled={true}
                    scopeKey="session:test-session"
                    scopeState={fileDetailsScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />
            );
        });

        expect(pushStateMock).toHaveBeenCalledTimes(0);
        expect(setParams).toHaveBeenCalledTimes(0);
        expect(windowStub.location.href).toBe('http://localhost:19364/settings/actions/session.list');
        windowStub.location.href = 'http://localhost:19364/session/test-session?server=http%3A%2F%2Flocalhost%3A53288';
    });

    it('restores the last stored pane state when a session remounts without pane url params', async () => {
        clearSessionPaneTestStorage();

        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };

        const openScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: true, activeTabId: 'terminal', tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };
        const closedScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: false, activeTabId: null, tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };

        let tree!: renderer.ReactTestRenderer;
        tree = (await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:restore-me"
                    scopeState={openScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />)).tree;

        await act(async () => {
            tree.unmount();
        });

        pane.openBottom.mockClear();
        pane.setBottomTab.mockClear();

        tree = (await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:restore-me"
                    scopeState={closedScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />)).tree;

        expect(pane.openBottom).toHaveBeenCalledWith({ tabId: 'terminal' });
        expect(pane.setBottomTab).toHaveBeenCalledWith('terminal');
    });

    it('persists pane closures so a later remount does not reopen cleared pane state', async () => {
        clearSessionPaneTestStorage();

        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };

        const openScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: true, activeTabId: 'terminal', tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };
        const closedScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: false, activeTabId: null, tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };

        let tree!: renderer.ReactTestRenderer;
        tree = (await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:close-me"
                    scopeState={openScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />)).tree;

        await act(async () => {
            tree.update(
                <Harness
                    enabled={true}
                    scopeKey="session:close-me"
                    scopeState={closedScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                    __updateToken="closed"
                />
            );
        });

        await act(async () => {
            tree.unmount();
        });

        pane.openBottom.mockClear();
        pane.setBottomTab.mockClear();

        tree = (await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:close-me"
                    scopeState={closedScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />)).tree;

        expect(pane.openBottom).toHaveBeenCalledTimes(0);
        expect(pane.setBottomTab).toHaveBeenCalledTimes(0);
    });

    it('stores what is open even while the URL names it', async () => {
        clearSessionPaneTestStorage();

        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };
        const storage = ensureSessionPaneTestStorage();
        const openScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: true, activeTabId: 'terminal', tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };
        const closedScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: false, activeTabId: null, tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };

        let tree!: renderer.ReactTestRenderer;
        tree = (await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:history-preference"
                    scopeState={openScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />)).tree;

        await act(async () => {
            tree.update(
                <Harness
                    enabled={true}
                    scopeKey="session:history-preference"
                    scopeState={closedScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                    __updateToken="closed"
                />
            );
        });

        expect(storage.getItem('happier.sessionPaneState.v1:session:history-preference')).toBeNull();

        await act(async () => {
            tree.update(
                <Harness
                    enabled={true}
                    scopeKey="session:history-preference"
                    scopeState={openScopeState}
                    urlState={{ bottomTabId: 'terminal' }}
                    pane={pane}
                    setParams={setParams}
                    __updateToken="replayed-from-url"
                />
            );
        });

        expect(storage.getItem('happier.sessionPaneState.v1:session:history-preference')).toBe('{"bottom":"terminal"}');
    });

    it('does not immediately overwrite URL params while applying initial URL state into pane state', async () => {
        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };

        const closedScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: false, activeTabId: null, tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };

        const urlState = {
            rightTabId: 'files' as const,
            bottomTabId: 'terminal' as const,
            details: { kind: 'commit' as const, sha: 'abc1234' },
        };

        let tree!: renderer.ReactTestRenderer;
        tree = (await renderScreen(<React.StrictMode>
                    <Harness
                        enabled={true}
                        scopeState={closedScopeState}
                        urlState={urlState}
                        pane={pane}
                        setParams={setParams}
                    />
                </React.StrictMode>)).tree;

        expect(pane.openRight).toHaveBeenCalledWith({ tabId: 'files' });
        expect(pane.openBottom).toHaveBeenCalledWith({ tabId: 'terminal' });
        expect(pane.openDetailsTab).toHaveBeenCalledWith(expect.objectContaining({ key: 'commit:abc1234', kind: 'commit' }));
        expect(setParams).toHaveBeenCalledTimes(0);

        // Simulate the immediate follow-up render before pane state reflects reconciliation.
        await act(async () => {
            tree.update(
                <React.StrictMode>
                    <Harness
                        enabled={true}
                        scopeState={closedScopeState}
                        urlState={urlState}
                        pane={pane}
                        setParams={setParams}
                        __updateToken="still-closed"
                    />
                </React.StrictMode>
            );
        });

        expect(setParams).toHaveBeenCalledTimes(0);

        const openScopeState = {
            right: { isOpen: true, activeTabId: 'files', tabState: {} },
            bottom: { isOpen: true, activeTabId: 'terminal', tabState: {} },
            details: {
                isOpen: true,
                tabs: [
                    {
                        key: 'commit:abc1234',
                        kind: 'commit',
                        title: 'abc1234',
                        resource: { kind: 'commit', sha: 'abc1234' },
                        isPinned: true,
                        isPreview: false,
                    },
                ],
                activeTabKey: 'commit:abc1234',
            },
        };

        await act(async () => {
            tree.update(
                <React.StrictMode>
                    <Harness
                        enabled={true}
                        scopeState={openScopeState}
                        urlState={urlState}
                        pane={pane}
                        setParams={setParams}
                        __updateToken="opened"
                    />
                </React.StrictMode>
            );
        });

        expect(setParams).toHaveBeenCalledTimes(0);
    });

    it('does not close details on initial mount when url state only specifies right', async () => {
        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };

        const openScopeState = {
            right: { isOpen: true, activeTabId: 'files', tabState: {} },
            bottom: { isOpen: false, activeTabId: null, tabState: {} },
            details: {
                isOpen: true,
                tabs: [
                    {
                        key: 'scmReview:working',
                        kind: 'scmReview',
                        title: 'Review',
                        resource: { kind: 'scmReview' },
                        isPinned: true,
                        isPreview: false,
                    },
                ],
                activeTabKey: 'scmReview:working',
            },
        };

        await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:one"
                    scopeState={openScopeState}
                    urlState={{ rightTabId: 'files' }}
                    pane={pane}
                    setParams={setParams}
                />);

        expect(pane.openRight).toHaveBeenCalledWith({ tabId: 'files' });
        expect(pane.setRightTab).toHaveBeenCalledWith('files');
        expect(pane.closeDetails).toHaveBeenCalledTimes(0);
    });

    it('writes state to url, and applies url changes back into pane state', async () => {
        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };
        const windowStub = ensurePaneUrlSyncWindow();
        windowStub.location.href = 'http://localhost:19364/session/history?server=http%3A%2F%2Flocalhost%3A53288';
        windowStub.history.state = { id: 'history-entry' };

        const openScopeState = {
            right: { isOpen: true, activeTabId: 'files', tabState: {} },
            bottom: { isOpen: true, activeTabId: 'terminal', tabState: {} },
            details: {
                isOpen: true,
                tabs: [
                    {
                        key: 'file:src/app.ts',
                        kind: 'file',
                        title: 'app.ts',
                        resource: { kind: 'file', path: 'src/app.ts' },
                        isPinned: true,
                        isPreview: false,
                    },
                ],
                activeTabKey: 'file:src/app.ts',
            },
        };

        let tree!: renderer.ReactTestRenderer;
        tree = (await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:history"
                    scopeState={openScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />)).tree;

        expect(setParams).toHaveBeenCalledWith({
            right: 'files',
            bottom: 'terminal',
            details: 'file',
            path: 'src/app.ts',
            sha: undefined,
        });
        // Simulate our own setParams being reflected back into the route.
        setParams.mockClear();
        await act(async () => {
            tree.update(
                <Harness
                    enabled={true}
                    scopeKey="session:history"
                    scopeState={openScopeState}
                    urlState={{ rightTabId: 'files', bottomTabId: 'terminal', details: { kind: 'file', path: 'src/app.ts' } }}
                    pane={pane}
                    setParams={setParams}
                    __updateToken="reflect"
                />
            );
        });

        // No reconciliation should happen for URL updates produced by our own sync.
        expect(pane.closeDetails).toHaveBeenCalledTimes(0);
        expect(pane.closeRight).toHaveBeenCalledTimes(0);
        expect(pane.closeBottom).toHaveBeenCalledTimes(0);

        // Simulate in-app navigation to the session without pane params.
        await act(async () => {
            tree.update(
                <Harness
                    enabled={true}
                    scopeKey="session:history"
                    scopeState={openScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                    __updateToken="back"
                />
            );
        });

        // The hook should reconcile pane state to match the URL.
        expect(pane.closeDetails).toHaveBeenCalledTimes(1);
        expect(pane.closeRight).toHaveBeenCalledTimes(1);
        expect(pane.closeBottom).toHaveBeenCalledTimes(1);
    });

    it('does not reconcile (close panes) when switching to a different scope key', async () => {
        const setParams = vi.fn();
        const pane1 = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };
        const pane2 = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };

        const openScopeState = {
            right: { isOpen: true, activeTabId: 'files', tabState: {} },
            bottom: { isOpen: true, activeTabId: 'terminal', tabState: {} },
            details: {
                isOpen: true,
                tabs: [
                    {
                        key: 'file:src/app.ts',
                        kind: 'file',
                        title: 'app.ts',
                        resource: { kind: 'file', path: 'src/app.ts' },
                        isPinned: true,
                        isPreview: false,
                    },
                ],
                activeTabKey: 'file:src/app.ts',
            },
        };

        let tree!: renderer.ReactTestRenderer;
        tree = (await renderScreen(<Harness
                    enabled={true}
                    scopeKey="session:one"
                    scopeState={openScopeState}
                    urlState={{ rightTabId: 'files', bottomTabId: 'terminal', details: { kind: 'file', path: 'src/app.ts' } }}
                    pane={pane1}
                    setParams={setParams}
                />)).tree;

        // Simulate navigation to a different session route where URL params no longer describe panes.
        // The hook should treat this as a fresh mount for the new scope and must not call close* on
        // the new pane (regression: session navigation closed details unexpectedly).
        await act(async () => {
            tree.update(
                <Harness
                    enabled={true}
                    scopeKey="session:two"
                    scopeState={openScopeState}
                    urlState={null}
                    pane={pane2}
                    setParams={setParams}
                    __updateToken="scope-change"
                />
            );
        });

        expect(pane2.closeDetails).toHaveBeenCalledTimes(0);
        expect(pane2.closeRight).toHaveBeenCalledTimes(0);
        expect(pane2.closeBottom).toHaveBeenCalledTimes(0);
    });

    it('does not write params when url already matches the derived scope state', async () => {
        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };

        const openScopeState = {
            right: { isOpen: true, activeTabId: 'files', tabState: {} },
            bottom: { isOpen: true, activeTabId: 'terminal', tabState: {} },
            details: {
                isOpen: true,
                tabs: [
                    {
                        key: 'file:src/app.ts',
                        kind: 'file',
                        title: 'app.ts',
                        resource: { kind: 'file', path: 'src/app.ts' },
                        isPinned: true,
                        isPreview: false,
                    },
                ],
                activeTabKey: 'file:src/app.ts',
            },
        };

        await renderScreen(<Harness
                    enabled={true}
                    scopeState={openScopeState}
                    urlState={{ rightTabId: 'files', bottomTabId: 'terminal', details: { kind: 'file', path: 'src/app.ts' } }}
                    pane={pane}
                    setParams={setParams}
                />);

        expect(setParams).toHaveBeenCalledTimes(0);
    });

    it('re-opens panes when browser forward restores pane params', async () => {
        const setParams = vi.fn();
        const pane = {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };

        const closedScopeState = {
            right: { isOpen: false, activeTabId: null, tabState: {} },
            bottom: { isOpen: false, activeTabId: null, tabState: {} },
            details: { isOpen: false, tabs: [], activeTabKey: null },
        };

        let tree!: renderer.ReactTestRenderer;
        tree = (await renderScreen(<Harness
                    enabled={true}
                    scopeState={closedScopeState}
                    urlState={null}
                    pane={pane}
                    setParams={setParams}
                />)).tree;

        expect(pane.openRight).toHaveBeenCalledTimes(0);
        expect(pane.openDetailsTab).toHaveBeenCalledTimes(0);

        await act(async () => {
            tree.update(
                <Harness
                    enabled={true}
                    scopeState={closedScopeState}
                    urlState={{ rightTabId: 'files', bottomTabId: 'terminal', details: { kind: 'file', path: 'src/app.ts' } }}
                    pane={pane}
                    setParams={setParams}
                />
            );
        });

        expect(pane.openRight).toHaveBeenCalledWith({ tabId: 'files' });
        expect(pane.openBottom).toHaveBeenCalledWith({ tabId: 'terminal' });
        expect(pane.openDetailsTab).toHaveBeenCalledWith(
            expect.objectContaining({
                key: 'file:src/app.ts',
                kind: 'file',
            })
        );
    });

    const nothingOpen = {
        right: { isOpen: false, activeTabId: null, tabState: {} },
        bottom: { isOpen: false, activeTabId: null, tabState: {} },
        details: { isOpen: false, tabs: [], activeTabKey: null },
    };

    function createPane() {
        ensurePaneUrlSyncWindow();
        return {
            openRight: vi.fn(),
            closeRight: vi.fn(),
            setRightTab: vi.fn(),
            openBottom: vi.fn(),
            closeBottom: vi.fn(),
            setBottomTab: vi.fn(),
            openDetailsTab: vi.fn(),
            closeDetails: vi.fn(),
        };
    }

    function traverseHistoryTo(sessionPathAndQuery: string, entryId: string) {
        const windowStub = ensurePaneUrlSyncWindow();
        windowStub.location.href = `http://localhost:19364${sessionPathAndQuery}`;
        windowStub.history.state = { id: entryId };
        windowStub.dispatchEvent?.({ type: 'popstate' });
    }

    it('keeps a closed file closed when Back or Forward lands on an entry that still names it', async () => {
        clearSessionPaneTestStorage();
        const setParams = vi.fn();
        const pane = createPane();
        // Installs the history listener, as any earlier session visit does.
        await renderScreen(<Harness enabled={false} scopeKey="session:revisit" scopeState={nothingOpen} urlState={null} pane={pane} setParams={setParams} />);

        traverseHistoryTo('/session/revisit?details=file&path=src%2Fapp.ts', 'entry-1');
        await renderScreen(<Harness
            enabled={true}
            scopeKey="session:revisit"
            scopeState={nothingOpen}
            urlState={{ details: { kind: 'file', path: 'src/app.ts' } }}
            pane={pane}
            setParams={setParams}
        />);

        expect(pane.openDetailsTab).not.toHaveBeenCalled();
        expect(setParams).toHaveBeenCalledWith({
            right: undefined, bottom: undefined, details: undefined, path: undefined, sha: undefined,
        });
    });

    it('restores what was open last, not what the history entry names, when Back returns to a session', async () => {
        clearSessionPaneTestStorage();
        const setParams = vi.fn();
        const pane = createPane();
        const bottomOpen = { ...nothingOpen, bottom: { isOpen: true, activeTabId: 'terminal', tabState: {} } };

        // The panel was opened while the URL already carried params.
        const first = await renderScreen(<Harness
            enabled={true} scopeKey="session:last-state" scopeState={bottomOpen}
            urlState={{ bottomTabId: 'terminal' }} pane={pane} setParams={setParams}
        />);
        await act(async () => { first.tree.unmount(); });
        pane.openBottom.mockClear();

        traverseHistoryTo('/session/last-state?details=file&path=src%2Fold.ts', 'entry-2');
        await renderScreen(<Harness
            enabled={true} scopeKey="session:last-state" scopeState={nothingOpen}
            urlState={{ details: { kind: 'file', path: 'src/old.ts' } }} pane={pane} setParams={setParams}
        />);

        expect(pane.openBottom).toHaveBeenCalledWith({ tabId: 'terminal' });
        expect(pane.openDetailsTab).not.toHaveBeenCalled();
    });

    it('still opens a file named by a new link after an earlier Back to the same address', async () => {
        clearSessionPaneTestStorage();
        const pane = createPane();
        await renderScreen(<Harness enabled={false} scopeKey="session:linked" scopeState={nothingOpen} urlState={null} pane={pane} setParams={vi.fn()} />);
        traverseHistoryTo('/session/linked?details=file&path=src%2Fapp.ts', 'entry-3');

        // A link pushes a new entry for the same address.
        ensurePaneUrlSyncWindow().history.state = { id: 'entry-4' };
        await renderScreen(<Harness
            enabled={true} scopeKey="session:linked" scopeState={nothingOpen}
            urlState={{ details: { kind: 'file', path: 'src/app.ts' } }} pane={pane} setParams={vi.fn()}
        />);

        expect(pane.openDetailsTab).toHaveBeenCalledTimes(1);
    });
});
