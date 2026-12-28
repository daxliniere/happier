import * as React from 'react';
import { act } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';

import { renderHook, renderScreen } from '@/dev/testkit';
import { sessionListRuntimeClock } from '@/hooks/session/sessionListRuntimeClock';
import type { SessionListViewItem } from '@/sync/domains/session/listing/sessionListViewData';
import { SessionTimeFilterModal } from './SessionTimeFilterModal';
import { useTimeFilteredSessions } from './useTimeFilteredSessions';

it('ages the oldest session out without a store update', async () => {
    vi.useFakeTimers();
    try {
        const now = Date.now();
        const rows: SessionListViewItem[] = [{
            type: 'session',
            session: {
                id: 'recent', createdAt: now - 59_000, updatedAt: now, seq: 1, active: false, activeAt: 0,
                metadata: null, metadataVersion: 1, agentStateVersion: 1, thinking: false, thinkingAt: 0, presence: 1,
            },
        }];
        const filter = { mode: 'duration', days: '', hours: '', minutes: '1', date: '' } as const;
        const hook = await renderHook(() => useTimeFilteredSessions(rows, filter, true));
        const initial = hook.getCurrent();
        expect(initial).toHaveLength(1);
        sessionListRuntimeClock.requestWake({}, now + 500);
        await act(async () => { vi.advanceTimersByTime(500); });
        expect(hook.getCurrent()).toBe(initial);
        await act(async () => { vi.advanceTimersByTime(501); });
        expect(hook.getCurrent()).toEqual([]);
        await hook.unmount();
    } finally {
        vi.useRealTimers();
    }
});

it('switches to the date field and prevents confirmation of impossible dates', async () => {
    const onApply = vi.fn();
    const screen = await renderScreen(
        <SessionTimeFilterModal initial={null} onApply={onApply} onClose={vi.fn()} />
    );
    await act(async () => screen.pressByTestId('session-time-mode:date'));
    await act(async () => screen.changeTextByTestId('session-time-date', '2024-02-30'));
    expect(screen.findByTestId('session-time-ok')?.props.disabled).toBe(true);
    await act(async () => screen.changeTextByTestId('session-time-date', '2024-02-29'));
    await act(async () => screen.pressByTestId('session-time-ok'));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ mode: 'date', date: '2024-02-29' }));
});

it.each(['cancel', 'ok'])('commits a changed duration only on OK (%s)', async action => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    const initial = { mode: 'duration', days: '', hours: '1', minutes: '', date: '' } as const;
    const screen = await renderScreen(
        <SessionTimeFilterModal initial={initial} onApply={onApply} onClose={onClose} />
    );
    await act(async () => screen.changeTextByTestId('session-time-minutes', '30'));
    expect(onApply).not.toHaveBeenCalled();
    await act(async () => screen.pressByTestId(`session-time-${action}`));
    expect(onClose).toHaveBeenCalledOnce();
    if (action === 'ok') expect(onApply).toHaveBeenCalledExactlyOnceWith({ ...initial, minutes: '30' });
    else expect(onApply).not.toHaveBeenCalled();
});
