import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@/dev/testkit';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function renderSelectableTextInScroller(
    os: 'android' | 'ios' | 'web',
    props: Readonly<{ keepNativeTextSelection?: boolean }> = {},
): Promise<unknown> {
    vi.resetModules();
    vi.doMock('react-native', async () => {
        const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
        return createReactNativeWebMock({
            Platform: { OS: os },
            Text: (textProps: any) => React.createElement('RNText', textProps, textProps.children),
        });
    });
    const { HorizontalOverflowScrollView } = await import('./HorizontalOverflowScrollView');
    const { Text } = await import('@/components/ui/text/Text');

    const screen = await renderScreen(
        <HorizontalOverflowScrollView {...props}>
            <Text selectable>wide content</Text>
        </HorizontalOverflowScrollView>,
    );
    return {
        selectable: screen.findByType('RNText' as any).props.selectable,
        wrapped: screen.findAllByType('HappierHorizontalOverflowContainer' as any).length === 1,
    };
}

describe('HorizontalOverflowScrollView (native text selection)', () => {
    it('suppresses native selection of descendant text on Android, where it fights the horizontal drag', async () => {
        const result = await renderSelectableTextInScroller('android');
        expect(result).toEqual({ selectable: false, wrapped: true });
    });

    it('keeps descendant text selectable on iOS and web', async () => {
        expect(await renderSelectableTextInScroller('ios')).toEqual({ selectable: true, wrapped: false });
        expect(await renderSelectableTextInScroller('web')).toEqual({ selectable: true, wrapped: false });
    });

    it('keeps descendant text selectable on Android when the owner opts out of suppression', async () => {
        expect(await renderSelectableTextInScroller('android', { keepNativeTextSelection: true })).toEqual({ selectable: true, wrapped: true });
    });
});

describe('HorizontalOverflowScrollView (web wheel scrolling)', () => {
    it('converts a vertical wheel to horizontal movement only while the strip can scroll', async () => {
        vi.resetModules();
        vi.doMock('react-native', async () => {
            const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
            return createReactNativeWebMock({ Platform: { OS: 'web' } });
        });
        const { HorizontalOverflowScrollView } = await import('./HorizontalOverflowScrollView');
        const viewport = Object.assign(new EventTarget(), { clientWidth: 100, scrollWidth: 140 });
        let offset = 0;
        const scrollNode = Object.defineProperty(viewport, 'scrollLeft', {
            get: () => offset,
            set: (value: number) => { offset = Math.max(0, Math.min(value, viewport.scrollWidth - viewport.clientWidth)); },
        });
        const screen = await renderScreen(
            <HorizontalOverflowScrollView testID="wheel-strip" scrollHorizontallyOnWheel>
                wide content
            </HorizontalOverflowScrollView>,
            { createNodeMock: (element) => element.props.testID === 'wheel-strip'
                ? { getScrollableNode: () => scrollNode }
                : null },
        );
        const wheel = (deltaY: number, extra = {}) => {
            const event = Object.assign(new Event('wheel', { cancelable: true }), { deltaMode: 0, deltaX: 0, deltaY, ...extra });
            viewport.dispatchEvent(event);
            return event.defaultPrevented;
        };

        expect(wheel(20)).toBe(true);
        expect(offset).toBe(20);
        expect(wheel(4, { deltaX: 15 })).toBe(false);
        expect(wheel(20, { ctrlKey: true })).toBe(false);
        expect(offset).toBe(20);
        expect(wheel(30)).toBe(true);
        expect(offset).toBe(40);
        expect(wheel(20)).toBe(false);
        expect(wheel(-20)).toBe(true);
        expect(offset).toBe(20);
        await screen.unmount();
        expect(wheel(20)).toBe(false);
    });
});
