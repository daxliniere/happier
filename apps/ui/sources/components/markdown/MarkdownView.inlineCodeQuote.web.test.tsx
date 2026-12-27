// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { isInlineCodeGestureClaimed } from './rendering/inlineCodeGestureClaim';
import { installMarkdownCommonModuleMocks } from './markdownTestHelpers';

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn(async () => true) }));

vi.mock('react-native-enriched-markdown', () => ({
    EnrichedMarkdownText: () => <p>Open <code>apps/ui/App.tsx</code> or run <code>git status</code>.</p>,
}));

vi.mock('./rendering/MarkdownInlineCodeMenu', () => ({
    MarkdownInlineCodeMenu: (props: { actions: readonly { id: string; onPress: () => void }[]; onClose: () => void }) => (
        <div>
            {props.actions.map((action) => <button key={action.id} data-testid={`menu-${action.id}`} onClick={action.onPress} />)}
            <button data-testid="menu-dismiss" onClick={props.onClose} />
        </div>
    ),
}));

installMarkdownCommonModuleMocks({
    reactNative: async () => {
        const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
        const { View, Text } = await import('react-native-web');
        return createReactNativeWebMock({ View, Text });
    },
});

it('holds the Quote bubble back only while the inline code menu may or does own the gesture', async () => {
    const { MarkdownView } = await import('./MarkdownView');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const resolve = vi.fn(async (text: string) =>
        text === 'apps/ui/App.tsx' ? [{ id: 'quote', label: 'Quote', onPress: vi.fn() }] : null);
    const dblclick = async (text: string) => {
        const target = Array.from(container.querySelectorAll('code')).find((node) => node.textContent === text);
        await act(async () => {
            target?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        });
    };
    const click = async (testId: string) => {
        await act(async () => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.click());
    };

    try {
        await act(async () => root.render(
            <MarkdownView markdown="Open `apps/ui/App.tsx` or run `git status`." resolveInlineCodeActions={resolve} />,
        ));
        await dblclick('git status');
        expect(isInlineCodeGestureClaimed()).toBe(false);

        for (const testId of ['menu-quote', 'menu-copy', 'menu-dismiss']) {
            await dblclick('apps/ui/App.tsx');
            expect(isInlineCodeGestureClaimed()).toBe(true);
            await click(testId);
            expect(isInlineCodeGestureClaimed()).toBe(false);
        }

        await dblclick('apps/ui/App.tsx');
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
    expect(isInlineCodeGestureClaimed()).toBe(false);
});
