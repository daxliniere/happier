import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderScreen, standardCleanup } from '@/dev/testkit';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-native', async () => {
    const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
    return createReactNativeWebMock({ Platform: { OS: 'android' } });
});

afterEach(() => {
    standardCleanup();
});

describe('MessageTimestamp on native', () => {
    // Unistyles wraps Pressable on native and calls Object.keys(style): null throws, undefined does not.
    it('never gives the pressable a null style', async () => {
        const { MessageTimestamp } = await import('./MessageTimestamp');
        const screen = await renderScreen(
            <MessageTimestamp
                messageId="m1"
                text="12:00"
                inverted={false}
                referenceTarget={{ sessionId: 's1', seq: 3 }}
            />,
        );

        const pressable = screen.findByTestId('transcript-message-timestamp-press:m1');
        expect(pressable).toBeTruthy();
        expect(pressable!.props.style).not.toBeNull();
    });
});
