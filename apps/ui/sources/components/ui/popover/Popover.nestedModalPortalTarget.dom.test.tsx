/**
 * @vitest-environment jsdom
 */
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

import { ModalPortalTargetProvider, useModalPortalTarget } from '@/modal/portal/ModalPortalTarget';

import { installPopoverCommonModuleMocks } from './popoverTestHelpers';

const route = vi.hoisted(() => ({ pathname: '/first' }));
vi.mock('expo-router', async () => {
    const { createExpoRouterMock } = await import('@/dev/testkit/mocks/router');
    return createExpoRouterMock({ pathname: () => route.pathname }).module;
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function flattenStyle(style: unknown): React.CSSProperties | undefined {
    if (style == null) return undefined;
    if (Array.isArray(style)) {
        return style.reduce<React.CSSProperties>((acc, entry) => ({ ...acc, ...(flattenStyle(entry) ?? {}) }), {});
    }
    if (typeof style === 'object') return style as React.CSSProperties;
    return undefined;
}

installPopoverCommonModuleMocks({
    reactNative: async () => {
        const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
        const View = React.forwardRef<HTMLDivElement, any>(function View(props, ref) {
            const { children, style, testID, nativeID, pointerEvents, onLayout: _onLayout, ...rest } = props;
            return React.createElement(
                'div',
                {
                    ...rest,
                    ref,
                    id: nativeID,
                    'data-testid': testID,
                    'data-pointer-events': pointerEvents,
                    style: flattenStyle(style),
                },
                children,
            );
        });
        return createReactNativeWebMock({
            Platform: {
                OS: 'web',
                select: <T,>(values: { web?: T; ios?: T; default?: T }) => values.web ?? values.default ?? values.ios,
            },
            View,
            Animated: {
                View,
            },
            StyleSheet: {
                absoluteFillObject: {},
                flatten: flattenStyle,
                create: (styles: unknown) => styles,
            },
        });
    },
});

describe('Popover nested modal portal target', () => {
    it('keeps clicks inside a portaled popover from activating its React ancestors', async () => {
        const { Popover } = await import('./Popover');
        const anchor = document.createElement('button');
        const container = document.createElement('div');
        const onUnderlyingRowClick = vi.fn();
        const onAction = vi.fn();
        document.body.append(anchor, container);
        const root = createRoot(container);
        try {
            await act(async () => {
                root.render(
                    <div onClick={onUnderlyingRowClick}>
                        <Popover
                            open
                            anchorRef={{ current: anchor }}
                            backdrop={false}
                            portal={{ web: true, native: false }}
                        >
                            {() => <button data-testid="popover-action" onClick={onAction}>Edit tag</button>}
                        </Popover>
                    </div>,
                );
            });

            const action = document.querySelector('[data-testid="popover-action"]');
            expect(action).not.toBeNull();
            await act(async () => {
                action!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            });

            expect(onAction).toHaveBeenCalledOnce();
            expect(onUnderlyingRowClick).not.toHaveBeenCalled();
        } finally {
            await act(async () => { root.unmount(); });
            anchor.remove();
            container.remove();
        }
    });

    it('dismisses when navigation changes the screen', async () => {
        const { Popover } = await import('./Popover');
        const anchor = document.createElement('button');
        const container = document.createElement('div');
        document.body.append(anchor, container);
        const close = vi.fn();
        const root = createRoot(container);
        const render = () => root.render(<Popover open anchorRef={{ current: anchor }} onRequestClose={close}>
            {() => <div />}
        </Popover>);
        try {
            route.pathname = '/first';
            await act(async () => { render(); });
            route.pathname = '/second';
            await act(async () => { render(); });
            expect(close).toHaveBeenCalledOnce();
        } finally {
            await act(async () => { root.unmount(); });
            anchor.remove();
            container.remove();
        }
    });

    async function withOpenPopover(
        props: Readonly<{ closeOnOutsideScroll?: boolean }>,
        run: (ctx: Readonly<{
            content: Element;
            outside: HTMLElement;
            close: ReturnType<typeof vi.fn>;
            /** Parent re-render that hands the popover a new close callback, as inline arrows do. */
            rerender: () => Promise<void>;
        }>) => Promise<void>,
    ) {
        const { Popover } = await import('./Popover');
        const anchor = document.createElement('button');
        const outside = document.createElement('div');
        const container = document.createElement('div');
        document.body.append(anchor, outside, container);
        const close = vi.fn();
        const root = createRoot(container);
        try {
            const anchorRef = { current: anchor };
            const render = () => act(async () => {
                root.render(<Popover open anchorRef={anchorRef} {...props} onRequestClose={() => close()}>
                    {() => <div data-testid="scrollable-content" />}
                </Popover>);
            });
            await render();
            const content = document.querySelector('[data-testid="scrollable-content"]');
            expect(content).not.toBeNull();
            await run({ content: content!, outside, close, rerender: render });
        } finally {
            await act(async () => { root.unmount(); });
            anchor.remove();
            outside.remove();
            container.remove();
        }
    }

    function dispatchTouch(
        target: Element,
        type: 'touchstart' | 'touchmove',
        clientY: number,
        { identifier = 0, held = [] }: Readonly<{ identifier?: number; held?: readonly object[] }> = {},
    ) {
        const touch = { identifier, clientX: 0, clientY };
        const event = new Event(type, { bubbles: true });
        // `held` are fingers already down; browsers list them ahead of newer ones.
        Object.defineProperty(event, 'touches', { value: [...held, touch] });
        Object.defineProperty(event, 'changedTouches', { value: [touch] });
        target.dispatchEvent(event);
    }

    it('stays open when the app scrolls something by itself', async () => {
        await withOpenPopover({}, async ({ outside, close }) => {
            await act(async () => { outside.dispatchEvent(new Event('scroll')); });
            expect(close).not.toHaveBeenCalled();
        });
    });

    it('dismisses on a wheel scroll outside but not inside or when zooming', async () => {
        await withOpenPopover({}, async ({ content, outside, close }) => {
            await act(async () => {
                content.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 20 }));
                outside.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 20, ctrlKey: true }));
            });
            expect(close).not.toHaveBeenCalled();
            await act(async () => { outside.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 20 })); });
            expect(close).toHaveBeenCalledOnce();
        });
    });

    it('dismisses on a swipe outside, ignoring jitter, held fingers and swipes inside', async () => {
        await withOpenPopover({}, async ({ content, outside, close }) => {
            await act(async () => {
                // A finger already down when the popover opened (long press) has no touchstart here.
                dispatchTouch(outside, 'touchmove', 100);
                dispatchTouch(content, 'touchstart', 0);
                dispatchTouch(content, 'touchmove', 100);
                dispatchTouch(outside, 'touchstart', 0);
                dispatchTouch(outside, 'touchmove', 4);
            });
            expect(close).not.toHaveBeenCalled();
            await act(async () => { dispatchTouch(outside, 'touchmove', 40); });
            expect(close).toHaveBeenCalledOnce();
        });
    });

    it('keeps following a swipe when the popover re-renders mid-gesture', async () => {
        await withOpenPopover({}, async ({ outside, close, rerender }) => {
            await act(async () => { dispatchTouch(outside, 'touchstart', 0); });
            await rerender();
            await act(async () => { dispatchTouch(outside, 'touchmove', 40); });
            expect(close).toHaveBeenCalledOnce();
        });
    });

    it('measures the finger that started the swipe, not one already held down', async () => {
        await withOpenPopover({}, async ({ outside, close }) => {
            // The long-press finger drifts while a second finger rests still outside.
            const held = [{ identifier: 1, clientX: 0, clientY: 300 }];
            await act(async () => {
                dispatchTouch(outside, 'touchstart', 0, { identifier: 2, held });
                dispatchTouch(outside, 'touchmove', 0, { identifier: 2, held });
            });
            expect(close).not.toHaveBeenCalled();
            await act(async () => { dispatchTouch(outside, 'touchmove', 40, { identifier: 2, held }); });
            expect(close).toHaveBeenCalledOnce();
        });
    });

    it('can ignore user scrolling while still dismissing on an outside press', async () => {
        await withOpenPopover({ closeOnOutsideScroll: false }, async ({ outside, close }) => {
            await act(async () => {
                outside.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 20 }));
                dispatchTouch(outside, 'touchstart', 0);
                dispatchTouch(outside, 'touchmove', 40);
            });
            expect(close).not.toHaveBeenCalled();
            await act(async () => { outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
            expect(close).toHaveBeenCalledOnce();
        });
    });

    it('provides a popover-local modal portal target to portaled popover content', async () => {
        const { Popover } = await import('./Popover');
        const parentModalTarget = document.createElement('div');
        const anchor = document.createElement('button');
        const container = document.createElement('div');
        document.body.append(parentModalTarget, anchor, container);
        const anchorRef = { current: anchor };
        const observedTargets: Array<unknown> = [];

        function Probe() {
            observedTargets.push(useModalPortalTarget());
            return React.createElement('span', { 'data-testid': 'probe' });
        }

        const root = createRoot(container);
        try {
            await act(async () => {
                root.render(
                    <ModalPortalTargetProvider target={parentModalTarget}>
                        <Popover
                            open
                            anchorRef={anchorRef}
                            backdrop={false}
                            portal={{ web: true, native: true }}
                        >
                            {() => <Probe />}
                        </Popover>
                    </ModalPortalTargetProvider>,
                );
            });

            expect(observedTargets.length).toBeGreaterThan(0);
            const latestTarget = observedTargets[observedTargets.length - 1];
            expect(latestTarget).toBeInstanceOf(HTMLElement);
            expect(latestTarget).not.toBe(parentModalTarget);
            expect((latestTarget as HTMLElement).getAttribute('data-happy-popover-modal-portal-target')).toBe('');
            expect(parentModalTarget.contains(latestTarget as Node)).toBe(true);
        } finally {
            await act(async () => {
                root.unmount();
            });
            parentModalTarget.remove();
            anchor.remove();
            container.remove();
        }
    });
});
