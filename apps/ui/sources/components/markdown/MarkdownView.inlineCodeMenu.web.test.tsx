// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { installMarkdownCommonModuleMocks } from './markdownTestHelpers';

const { setStringAsync } = vi.hoisted(() => ({ setStringAsync: vi.fn<(value: string) => Promise<boolean>>() }));
vi.mock('expo-clipboard', () => ({ setStringAsync }));

vi.mock('react-native-enriched-markdown', () => ({
    EnrichedMarkdownText: () => <p>Open <code>apps/ui/App.tsx</code> or run <code>git status</code>.</p>,
}));

function menuAction(id: string) {
    return document.querySelector<HTMLElement>(`[data-testid="markdown-inline-code-menu-${id}"]`);
}

installMarkdownCommonModuleMocks({
    reactNative: async () => {
        const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
        const { View, Text, Pressable, ScrollView } = await import('react-native-web');
        return createReactNativeWebMock({ View, Text, Pressable, ScrollView });
    },
});

it('offers Copy plus the resolved actions for an openable span and copies everything else immediately', async () => {
    const { MarkdownView } = await import('./MarkdownView');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const openFile = vi.fn();
    const resolveInlineCodeActions = vi.fn(async (text: string) =>
        text === 'apps/ui/App.tsx' ? [{ id: 'open-file', label: 'Open file', onPress: openFile }] : null);
    const dblclick = async (text: string) => {
        const target = Array.from(container.querySelectorAll('code')).find((node) => node.textContent === text);
        expect(target).toBeDefined();
        await act(async () => {
            target?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        });
    };

    try {
        await act(async () => root.render(
            <MarkdownView markdown="Open `apps/ui/App.tsx` or run `git status`." resolveInlineCodeActions={resolveInlineCodeActions} />,
        ));

        setStringAsync.mockResolvedValue(true);
        await dblclick('git status');
        expect(resolveInlineCodeActions).toHaveBeenCalledWith('git status');
        expect(setStringAsync).toHaveBeenCalledWith('git status');
        expect(menuAction('copy')).toBeNull();

        setStringAsync.mockClear();
        await dblclick('apps/ui/App.tsx');
        expect(setStringAsync).not.toHaveBeenCalled();
        const labels = Array.from(document.querySelectorAll('[data-testid^="markdown-inline-code-menu-"]')).map((node) => node.textContent);
        expect(labels).toEqual(['Copy', 'Open file']);

        await act(async () => {
            menuAction('open-file')?.click();
        });
        expect(openFile).toHaveBeenCalledTimes(1);
        expect(menuAction('copy')).toBeNull();

        await dblclick('apps/ui/App.tsx');
        await act(async () => {
            menuAction('copy')?.click();
        });
        expect(setStringAsync).toHaveBeenCalledWith('apps/ui/App.tsx');
        expect(menuAction('copy')).toBeNull();
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it.each([true, false])('copies when the row scrolls out during lookup (hit: %s)', async (hit) => {
    const { MarkdownView } = await import('./MarkdownView');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    setStringAsync.mockClear();
    try {
        await act(async () => root.render(
            <MarkdownView markdown="Run `git status`." resolveInlineCodeActions={async () =>
                hit ? [{ id: 'open-file', label: 'Open file', onPress: vi.fn() }] : null} />,
        ));
        await act(async () => {
            container.querySelector('code:last-of-type')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
            container.remove();
        });
        expect(setStringAsync).toHaveBeenCalledWith('git status');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it('ignores a slower earlier lookup once a newer double click has taken over', async () => {
    const { MarkdownView } = await import('./MarkdownView');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const pending: Record<string, (value: { id: string; label: string; onPress: () => void }[] | null) => void> = {};
    const resolveInlineCodeActions = vi.fn((text: string) => new Promise<{ id: string; label: string; onPress: () => void }[] | null>((resolve) => {
        pending[text] = resolve;
    }));
    const dblclick = async (text: string) => {
        const target = Array.from(container.querySelectorAll('code')).find((node) => node.textContent === text);
        await act(async () => {
            target?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        });
    };
    const first = vi.fn();
    const second = vi.fn();

    try {
        await act(async () => root.render(
            <MarkdownView markdown="Open `apps/ui/App.tsx` or run `git status`." resolveInlineCodeActions={resolveInlineCodeActions} />,
        ));
        await dblclick('apps/ui/App.tsx');
        await dblclick('git status');
        await act(async () => pending['git status']?.([{ id: 'open-file', label: 'Open file', onPress: second }]));
        await act(async () => pending['apps/ui/App.tsx']?.([{ id: 'open-file', label: 'Open file', onPress: first }]));

        await act(async () => {
            menuAction('open-file')?.click();
        });
        expect(second).toHaveBeenCalledTimes(1);
        expect(first).not.toHaveBeenCalled();
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});
