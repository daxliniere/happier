import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@/dev/testkit';
import { installModalComponentCommonModuleMocks } from './modalComponentTestHelpers';
import { ModalCardFrame } from './WebAlertModal';


(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const baseModalSpy = vi.fn();

vi.mock('./BaseModal', () => ({
    BaseModal: (props: any) => {
        baseModalSpy(props);
        return React.createElement('BaseModal', props, props.children);
    },
}));

installModalComponentCommonModuleMocks({
    reactNative: async () => {
        const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
        return createReactNativeWebMock({
            View: (props: any) => React.createElement('View', props, props.children),
            Text: (props: any) => React.createElement('Text', props, props.children),
            Pressable: (props: any) => React.createElement('Pressable', props, props.children),
            Platform: {
                OS: 'web',
                select: (v: any) => v.web ?? v.default ?? null,
            },
        });
    },
});

vi.mock('@/constants/Typography', () => ({
    Typography: { default: () => ({}) },
}));

function getTextContent(node: any): string {
    const child = node?.findByType?.('Text' as any);
    const value = child?.props?.children;
    return Array.isArray(value) ? value.join('') : String(value ?? '');
}

function getNodeByTestID(screen: { findByTestId: (testID: string) => any }, testID: string) {
    return screen.findByTestId(testID);
}

describe('WebAlertModal', () => {
    it('keeps alert body content intrinsically measurable inside fit-layout cards', async () => {
        const { WebAlertModal } = await import('./WebAlertModal');

        const screen = await renderScreen(<WebAlertModal
                    config={{
                        id: 'remove-relay',
                        type: 'confirm',
                        title: 'Remove Relay',
                        message: 'Remove "localhost:52753" from saved relays?',
                        cancelText: 'Cancel',
                        confirmText: 'Remove',
                    }}
                    onClose={vi.fn()}
                    onConfirm={vi.fn()}
                />);

        // The body scrolls so a long message cannot push the buttons out of reach, and the scroll
        // container keeps its intrinsic height (no zero flex basis) inside the fit-layout card.
        const scroll = screen.findByTestId('modal-card-body-scroll');
        if (scroll == null) {
            throw new Error('expected modal card body scroll container to exist');
        }
        const style = Object.assign({}, ...[scroll.props.style].flat(5));
        expect(style).toMatchObject({ flexGrow: 1, flexShrink: 1, minHeight: 0 });
        expect(style.flexBasis).toBeUndefined();
    });

    it('wraps the dialog content in the shared card frame and keeps backdrop dismissal disabled', async () => {
        const { WebAlertModal } = await import('./WebAlertModal');

        baseModalSpy.mockClear();
        const onClose = vi.fn();
        const onConfirm = vi.fn();

        await renderScreen(<WebAlertModal
                    config={{
                        id: 'test-confirm',
                        type: 'confirm',
                        title: 'Push local commits',
                        message: 'Remote: origin',
                        cancelText: 'Cancel',
                        confirmText: 'Push',
                    }}
                    onClose={onClose}
                    onConfirm={onConfirm}
                />);

        const [baseModalProps] = baseModalSpy.mock.calls.at(-1)!;
        expect(baseModalProps.closeOnBackdrop).toBe(false);
        expect(baseModalProps.showBackdrop).toBe(true);

        const modalCardFrame = React.Children.toArray(baseModalProps.children).find((child: any) => child.type === ModalCardFrame);
        expect(modalCardFrame).toBeDefined();
    });

    it('renders confirm buttons as accessible Pressables on web', async () => {
        const { WebAlertModal } = await import('./WebAlertModal');

        baseModalSpy.mockClear();
        const onClose = vi.fn();
        const onConfirm = vi.fn();

        const screen = await renderScreen(<WebAlertModal
                    config={{
                        id: 'test-confirm',
                        type: 'confirm',
                        title: 'Push local commits',
                        message: 'Remote: origin',
                        cancelText: 'Cancel',
                        confirmText: 'Push',
                    }}
                    onClose={onClose}
                    onConfirm={onConfirm}
                />);

        const pressables = [
            getNodeByTestID(screen, 'web-modal-cancel'),
            getNodeByTestID(screen, 'web-modal-confirm'),
        ];

        for (const pressable of pressables) {
            const text = getTextContent(pressable);
            expect(pressable.props.accessibilityRole).toBe('button');
            expect(pressable.props.accessibilityLabel).toBe(text);
        }
    });

    it('wraps long text inside the card and sets a bare error code apart in smaller type', async () => {
        const { WebAlertModal } = await import('./WebAlertModal');

        const screen = await renderScreen(<WebAlertModal
            config={{ id: 'test-code', type: 'alert', title: 'Switch unavailable', message: 'agy reported:\nprovider_session_state_unavailable_for_resume' }}
            onClose={vi.fn()}
        />);

        const flatten = (style: unknown): Record<string, unknown> => Object.assign({}, ...[style].flat(5));
        const texts = screen.root.findAll((node: any) => node.type === 'Text');
        const code = texts.find((node: any) => node.props.children === 'provider_session_state_unavailable_for_resume');
        const body = texts.find((node: any) => node !== code && flatten(node.props.style).overflowWrap === 'anywhere' && flatten(node.props.style).fontSize === 13);

        expect(flatten(code?.props.style).fontSize).toBe(11);
        expect(flatten(body?.props.style)).toMatchObject({ alignSelf: 'stretch', minWidth: 0 });
    });
});
