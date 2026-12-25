// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';

import { installMarkdownCommonModuleMocks } from './markdownTestHelpers';

const { setStringAsync } = vi.hoisted(() => ({ setStringAsync: vi.fn<(value: string) => Promise<boolean>>() }));
vi.mock('expo-clipboard', () => ({ setStringAsync }));

vi.mock('react-native-enriched-markdown', () => ({
    EnrichedMarkdownText: () => (
        <>
            <p>Run <code>git diff -- apps/ui</code> in the checkout.</p>
            <pre><code>git status</code></pre>
            <a href="https://example.com"><code>linked code</code></a>
            <button type="button"><code>button code</code></button>
        </>
    ),
}));

installMarkdownCommonModuleMocks({
    reactNative: async () => {
        const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
        const { View, Text, ScrollView, Pressable } = await import('react-native-web');
        return createReactNativeWebMock({ View, Text, ScrollView, Pressable });
    },
});

beforeEach(() => setStringAsync.mockReset());

it('copies the whole inline code span on a double click and confirms a successful write', async () => {
    const { MarkdownView } = await import('./MarkdownView');
    const { useUnistyles } = await import('react-native-unistyles');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const toast = () => container.querySelector('[data-testid="markdown-inline-code-copied"]');
    const rect = (x: number, y: number, width: number, height: number) => new DOMRect(x, y, width, height);
    let anchor = rect(85, 80, 100, 20);
    container.style.overflow = 'auto';
    const measure = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        if (this === container) return rect(40, 40, 300, 260);
        if (this.matches('p > code')) return anchor;
        if (this.getAttribute('data-testid') === 'markdown-inline-code-copied') return rect(0, 0, 76, 24);
        if (this.getAttribute('data-testid') === 'markdown-static-render-content') return rect(40, 40, 300, 400);
        return rect(0, 0, 0, 0);
    });
    const click = async (selector: string, type: string) => {
        const target = container.querySelector(selector);
        expect(target).not.toBeNull();
        await act(async () => {
            target?.dispatchEvent(new MouseEvent(type, { bubbles: true }));
        });
    };

    try {
        await act(async () => root.render(<MarkdownView markdown={'Run `git diff -- apps/ui` in the checkout.'} />));
        await click('p > code', 'click');
        await click('p', 'dblclick');
        await click('pre > code', 'dblclick');
        await click('a > code', 'dblclick');
        await click('button > code', 'dblclick');
        expect(setStringAsync).not.toHaveBeenCalled();

        setStringAsync.mockResolvedValueOnce(false);
        await click('p > code', 'dblclick');
        expect(setStringAsync).toHaveBeenCalledWith('git diff -- apps/ui');
        expect(toast()).toBeNull();

        setStringAsync.mockResolvedValueOnce(true);
        await click('p > code', 'dblclick');
        expect(setStringAsync).toHaveBeenCalledTimes(2);
        const toastEl = toast();
        expect(toastEl?.textContent).toBe('Copied!');
        const expectedBorderProbe = document.createElement('div');
        expectedBorderProbe.style.borderTopColor = useUnistyles().theme.colors.border.strong;
        const toastStyle = window.getComputedStyle(toastEl!);
        expect(toastStyle.borderTopWidth).toBe('2px');
        expect(toastStyle.borderTopColor).toBe(expectedBorderProbe.style.borderTopColor);

        const position = () => {
            const wrapper = toast()?.parentElement;
            return { left: parseFloat(wrapper?.style.left ?? ''), top: parseFloat(wrapper?.style.top ?? '') };
        };
        const right = position();
        expect(right.left + 40).toBeGreaterThan(anchor.right);
        expect(right.top + 40).toBeLessThan(anchor.bottom);

        anchor = rect(180, 80, 145, 20);
        setStringAsync.mockResolvedValueOnce(true);
        await click('p > code', 'dblclick');
        const below = position();
        expect(below.left + 40).toBe(anchor.left);
        expect(below.top + 40).toBeGreaterThan(anchor.bottom);

        anchor = rect(180, 270, 145, 20);
        setStringAsync.mockResolvedValueOnce(true);
        await click('p > code', 'dblclick');
        const above = position();
        expect(above.left + 40).toBe(anchor.left);
        expect(above.top + 40 + 24).toBeLessThan(anchor.top);
    } finally {
        await act(async () => root.unmount());
        measure.mockRestore();
        container.remove();
    }
});

it('copies a full snippet from the real fallback table renderer', async () => {
    const { MarkdownView } = await import('./MarkdownView');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<MarkdownView markdown={'| Command |\n| --- |\n| ``a ` b`` |'} />));
        const snippet = Array.from(container.querySelectorAll('[data-markdown-inline-code]')).find((span) => span.textContent === 'a ` b');
        expect(snippet).toBeDefined();
        setStringAsync.mockResolvedValueOnce(true);
        const event = new MouseEvent('dblclick', { bubbles: true, cancelable: true });
        await act(async () => { snippet?.dispatchEvent(event); });
        expect(setStringAsync).toHaveBeenCalledExactlyOnceWith('a ` b');
        expect(event.defaultPrevented).toBe(false);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});
