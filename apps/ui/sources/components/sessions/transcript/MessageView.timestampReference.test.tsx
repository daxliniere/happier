import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderScreen, standardCleanup } from '@/dev/testkit';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const copySpy = vi.fn(async (_text: string) => true);

vi.mock('@/utils/ui/clipboard', () => ({ setClipboardStringSafe: (text: string) => copySpy(text) }));

vi.mock('@/sync/domains/state/storage', async () => {
    const { createStorageModuleStub } = await import('@/dev/testkit/mocks/storage');
    return createStorageModuleStub({
        storage: { getState: () => ({ sessions: { s1: { id: 's1', metadata: { summary: { text: 'Fix [the] bug' } } } } }) },
    });
});

afterEach(() => {
    standardCleanup();
    copySpy.mockClear();
});

async function renderRow(seq: number | null) {
    const { MessageActionRow } = await import('./messageActions/MessageActionRow');
    return renderScreen(
        <MessageActionRow
            messageId="m1"
            timestampText="Dec 23, 2026, 4:00 PM"
            referenceTarget={{ sessionId: 's1', seq }}
            showActions={false}
            isWeb
            invertTimestampAndActions={false}
        >
            {null}
        </MessageActionRow>,
    );
}

async function press(screen: Awaited<ReturnType<typeof renderRow>>) {
    await act(async () => {
        screen.findByTestId('transcript-message-timestamp-press:m1')!.props.onPress();
    });
}

describe('double-clicking a transcript timestamp', () => {
    it('copies a link to that message and confirms it', async () => {
        const screen = await renderRow(42);
        await press(screen);
        expect(copySpy).not.toHaveBeenCalled();
        await press(screen);
        expect(copySpy).toHaveBeenCalledWith('[Message seq 42 in "Fix \\[the\\] bug"](/session/s1?jumpSeq=42)');
        expect(screen.findByTestId('transcript-message-reference-copied:m1')).toBeTruthy();
    });

    it('offers nothing for a message the server has not sequenced yet', async () => {
        const screen = await renderRow(null);
        expect(screen.findByTestId('transcript-message-timestamp-press:m1')).toBeNull();
    });
});
