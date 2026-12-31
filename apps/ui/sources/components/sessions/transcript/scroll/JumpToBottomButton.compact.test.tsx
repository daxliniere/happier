import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderScreen } from '@/dev/testkit';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const runtimeState = vi.hoisted(() => ({
    breakpoint: 'lg',
    screen: { width: 1200, height: 800 },
}));

vi.mock('react-native-unistyles', async () => {
    const { createUnistylesMock } = await import('@/dev/testkit/mocks/unistyles');
    const mock = await createUnistylesMock();
    return {
        ...mock,
        useUnistyles: () => {
            const current = mock.useUnistyles();
            return {
                ...current,
                rt: {
                    ...current.rt,
                    breakpoint: runtimeState.breakpoint,
                    screen: runtimeState.screen,
                },
            };
        },
    };
});

vi.mock('@expo/vector-icons', () => ({
    Ionicons: (props: Record<string, unknown>) => React.createElement('Ionicons', props),
}));

vi.mock('@/text', () => ({
    t: (key: string, params?: { count?: number }) =>
        key === 'settingsSession.transcript.jumpToBottomButtonNewActivityLabel'
            ? `new-activity:${String(params?.count)}`
            : key,
}));

describe('JumpToBottomButton compact layout', () => {
    beforeEach(() => {
        runtimeState.breakpoint = 'lg';
        runtimeState.screen = { width: 1200, height: 800 };
    });

    it('keeps label and count visible on large screens', async () => {
        const { JumpToBottomButton } = await import('./JumpToBottomButton');
        const screen = await renderScreen(
            <JumpToBottomButton count={3} onPress={() => {}} testID="jump" />,
        );

        expect(screen.getTextContent()).toContain('settingsSession.transcript.jumpToBottomButtonLabel');
        expect(screen.getTextContent()).toContain('3');
    });

    it('hides the label but keeps the count visible on smaller screens', async () => {
        runtimeState.breakpoint = 'md';
        runtimeState.screen = { width: 500, height: 800 };

        const { JumpToBottomButton } = await import('./JumpToBottomButton');
        const screen = await renderScreen(
            <JumpToBottomButton count={3} onPress={() => {}} testID="jump" />,
        );

        expect(screen.getTextContent()).not.toContain('settingsSession.transcript.jumpToBottomButtonLabel');
        expect(screen.getTextContent()).toContain('3');
        expect(screen.findByTestId('jump')?.props.accessibilityLabel).toBe('new-activity:3');
        expect(screen.findByType('Icon')).toBeTruthy();
    });

    it('uses compact layout for activity presentation on large screens', async () => {
        const { JumpToBottomButton } = await import('./JumpToBottomButton');
        const screen = await renderScreen(
            <JumpToBottomButton count={3} onPress={() => {}} presentation="activity" testID="jump" />,
        );

        expect(screen.getTextContent()).not.toContain('settingsSession.transcript.jumpToBottomButtonLabel');
        expect(screen.getTextContent()).toContain('3');
        expect(screen.findByTestId('jump')?.props.accessibilityLabel).toBe('new-activity:3');
    });

    it('uses the generic accessibility label without new activity', async () => {
        const { JumpToBottomButton } = await import('./JumpToBottomButton');
        const screen = await renderScreen(
            <JumpToBottomButton count={0} onPress={() => {}} testID="jump" />,
        );

        expect(screen.findByTestId('jump')?.props.accessibilityLabel).toBe('settingsSession.transcript.jumpToBottomButtonLabel');
    });

    it('renders the top direction with its own label and a busy indicator that keeps it pressable', async () => {
        const onPress = vi.fn();
        const { JumpToBottomButton } = await import('./JumpToBottomButton');
        const idle = await renderScreen(
            <JumpToBottomButton count={5} direction="top" onPress={onPress} testID="jump-top" />,
        );

        expect(idle.getTextContent()).toContain('settingsSession.transcript.jumpToTopButtonLabel');
        expect(idle.getTextContent()).not.toContain('5');

        const busy = await renderScreen(
            <JumpToBottomButton count={0} busy direction="top" onPress={onPress} testID="jump-top" />,
        );
        expect(busy.findByTestId('jump-top')?.props.accessibilityLabel).toBe('settingsSession.transcript.jumpToTopButtonLoadingLabel');
        expect(busy.findByTestId('jump-top')?.props.disabled).not.toBe(true);
    });

    it('hides the label on a large screen when the pane asks for compact', async () => {
        const { JumpToBottomButton } = await import('./JumpToBottomButton');
        const screen = await renderScreen(
            <JumpToBottomButton count={0} onPress={() => {}} compact testID="jump" />,
        );

        expect(screen.getTextContent()).not.toContain('settingsSession.transcript.jumpToBottomButtonLabel');
        expect(screen.findByType('Icon')).toBeTruthy();
    });

    it('goes compact for a message pane narrower than the threshold, not at or above it', async () => {
        const { shouldUseCompactJumpButtons, JUMP_BUTTONS_COMPACT_BELOW_PANE_WIDTH_PX } = await import('./compactJumpButtons');

        expect(JUMP_BUTTONS_COMPACT_BELOW_PANE_WIDTH_PX).toBe(1145);
        expect(shouldUseCompactJumpButtons(1144)).toBe(true);
        expect(shouldUseCompactJumpButtons(1145)).toBe(false);
    });
});
