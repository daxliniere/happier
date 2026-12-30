import * as React from 'react';
import { act } from 'react-test-renderer';
import { beforeEach, expect, it, vi } from 'vitest';

import { renderHook, renderScreen } from '@/dev/testkit';
import { sessionListRuntimeClock } from '@/hooks/session/sessionListRuntimeClock';
import type { SessionListViewItem } from '@/sync/domains/session/listing/sessionListViewData';
import { SessionTimeFilterModal } from './SessionTimeFilterModal';
import { useTimeFilteredSessions } from './useTimeFilteredSessions';

const saved = vi.hoisted(() => ({ value: null as unknown, set: vi.fn() }));
vi.mock('@/sync/domains/state/storage', async () => {
    const { createStorageModuleStub } = await import('@/dev/testkit/mocks/storage');
    return createStorageModuleStub({ useLocalSettingMutable: () => [saved.value, saved.set] });
});

beforeEach(() => {
    saved.value = null;
    saved.set.mockClear();
});

it('pre-fills the last applied values and remembers new ones only on OK', async () => {
    saved.value = { mode: 'duration', days: '', hours: '30', minutes: '', date: '' };
    const screen = await renderScreen(<SessionTimeFilterModal initial={null} onApply={vi.fn()} onClose={vi.fn()} />);
    expect(screen.findByTestId('session-time-hours')?.props.value).toBe('30');
    await act(async () => screen.changeTextByTestId('session-time-hours', '12'));
    await act(async () => screen.pressByTestId('session-time-cancel'));
    expect(saved.set).not.toHaveBeenCalled();
    await act(async () => screen.pressByTestId('session-time-ok'));
    expect(saved.set).toHaveBeenCalledExactlyOnceWith({ ...(saved.value as object), hours: '12' });
});

it.each([false, true])('ages the oldest session out only while visible (hidden at expiry: %s)', async hidden => {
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
        let active = true;
        const hook = await renderHook(() => useTimeFilteredSessions(rows, filter, active));
        const initial = hook.getCurrent();
        expect(initial).toHaveLength(1);
        sessionListRuntimeClock.requestWake({}, now + 500);
        await act(async () => { vi.advanceTimersByTime(500); });
        expect(hook.getCurrent()).toBe(initial);
        if (hidden) {
            active = false;
            await hook.rerender();
        }
        await act(async () => { vi.advanceTimersByTime(501); });
        if (hidden) {
            await hook.rerender();
            expect(hook.getCurrent()).toBe(initial);
            active = true;
            await hook.rerender();
        }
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
    expect(screen.findByTestId('session-time-mode:duration')?.props.accessibilityRole).toBe('tab');
    await act(async () => screen.pressByTestId('session-time-mode:date'));
    expect(screen.findByTestId('session-time-mode:date')?.props.accessibilityState).toEqual({ selected: true });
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

it('applies on Enter exactly like OK, and ignores Enter while the value is invalid', async () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    const screen = await renderScreen(<SessionTimeFilterModal initial={null} onApply={onApply} onClose={onClose} />);
    const pressEnter = () => act(async () => screen.findByTestId('session-time-hours')?.props.onSubmitEditing());
    await pressEnter();
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => screen.changeTextByTestId('session-time-hours', '30'));
    await pressEnter();
    expect(onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hours: '30' }));
    expect(saved.set).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
});

it.each(['duration', 'date'] as const)('themes the %s field text and placeholder', async mode => {
    const initial = { mode, days: '', hours: '', minutes: '', date: '' };
    const screen = await renderScreen(<SessionTimeFilterModal initial={initial} onApply={vi.fn()} onClose={vi.fn()} />);
    const input = screen.findByTestId(mode === 'date' ? 'session-time-date' : 'session-time-hours');
    expect(input?.props.placeholderTextColor).toBeTruthy();
    expect(Object.assign({}, ...[input?.props.style].flat(Infinity)).color).toBeTruthy();
});
