// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { isInlineCodeGestureClaimed } from './rendering/inlineCodeGestureClaim';
import { installMarkdownCommonModuleMocks } from './markdownTestHelpers';

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn(async () => true) }));

vi.mock('react-native-enriched-markdown', () => ({
    EnrichedMarkdownText: () => <p><span>Open </span><code>apps/ui/App.tsx</code> or run <code>git status</code>.</p>,
}));

installMarkdownCommonModuleMocks({
    reactNative: async () => {
        const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
        const { View, Text, Pressable, ScrollView } = await import('react-native-web');
        return createReactNativeWebMock({ View, Text, Pressable, ScrollView });
    },
});

it('holds the Quote bubble back only while the inline code menu may or does own the gesture', async () => {
    const { MarkdownView } = await import('./MarkdownView');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const quote = vi.fn();
    const resolve = vi.fn(async (text: string) =>
        text === 'apps/ui/App.tsx' ? [{ id: 'quote', label: 'Quote', onPress: () => quote(text) }] : null);
    const dblclick = async (text: string) => {
        const target = Array.from(container.querySelectorAll('code')).find((node) => node.textContent === text);
        await act(async () => {
            target?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        });
    };

    try {
        await act(async () => root.render(
            <MarkdownView markdown="Open `apps/ui/App.tsx` or run `git status`." resolveInlineCodeActions={resolve} />,
        ));
        await dblclick('git status');
        expect(isInlineCodeGestureClaimed()).toBe(false);

        for (const action of ['quote', 'copy', 'escape', 'outside']) {
            await dblclick('apps/ui/App.tsx');
            expect(isInlineCodeGestureClaimed()).toBe(true);
            await act(async () => {
                if (action === 'escape') document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                else if (action === 'outside') document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
                else document.querySelector<HTMLElement>(`[data-testid="markdown-inline-code-menu-${action}"]`)?.click();
            });
            expect(isInlineCodeGestureClaimed()).toBe(false);
        }
        expect(quote).toHaveBeenCalledWith('apps/ui/App.tsx');

        await dblclick('apps/ui/App.tsx');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
    expect(isInlineCodeGestureClaimed()).toBe(false);
});

it('leaves a newer selection available for Quote when the file lookup finishes', async () => {
    const { MarkdownView } = await import('./MarkdownView');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const selection = document.getSelection()!;
    try {
        await act(async () => root.render(
            <MarkdownView markdown="Open `apps/ui/App.tsx`." resolveInlineCodeActions={async () => [
                { id: 'open-file', label: 'Open file', onPress: vi.fn() },
            ]} />,
        ));
        const code = container.querySelector('code')!;
        await act(async () => {
            selection.selectAllChildren(code);
            code.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
            selection.collapse(container.querySelector('p')!, 0);
        });
        expect(isInlineCodeGestureClaimed()).toBe(false);
        await act(async () => {
            selection.selectAllChildren(code);
            code.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
            selection.selectAllChildren(container.querySelector('p')!.firstChild!);
        });
        expect(isInlineCodeGestureClaimed()).toBe(false);
        expect(selection.toString()).toBe('Open ');

        selection.selectAllChildren(code);
        await act(async () => { code.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
        expect(isInlineCodeGestureClaimed()).toBe(true);
        selection.selectAllChildren(container.querySelector('p')!.firstChild!);
        await act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
        expect(isInlineCodeGestureClaimed()).toBe(false);
        expect(selection.toString()).toBe('Open ');
    } finally {
        selection.removeAllRanges();
        await act(async () => root.unmount());
        container.remove();
    }
});
