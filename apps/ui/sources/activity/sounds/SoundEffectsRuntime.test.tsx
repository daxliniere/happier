import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-test-renderer';
import type { SessionRuntimeIssueV1 } from '@happier-dev/protocol';

import { renderScreen } from '@/dev/testkit';
import { createSessionFixture } from '@/dev/testkit/fixtures/sessionFixtures';
import { clearActiveViewingSessionId, setActiveViewingSessionId } from '@/sync/domains/session/activeViewingSession';
import { buildSessionListRenderableFromSession } from '@/sync/domains/session/listing/sessionListRenderable';
import { getStorage } from '@/sync/domains/state/storage';
import { AppState, Platform } from 'react-native';

import { SOUND_EFFECT_SOURCES } from './soundEffectSources';

type ReactActEnvironmentGlobal = typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
};
(globalThis as ReactActEnvironmentGlobal).IS_REACT_ACT_ENVIRONMENT = true;

const initialStorageState = getStorage().getState();
const initialAppState = AppState.currentState;

vi.mock('react-native', async () => {
    const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
    return createReactNativeWebMock({ Platform: { OS: 'android' } });
});

// expo-audio is the native playback boundary; the runtime, bus, store and catalog stay real.
const audio = vi.hoisted(() => ({
    played: [] as unknown[],
    volumes: [] as number[],
    setAudioModeAsync: vi.fn(async () => {}),
}));
vi.mock('expo-audio', () => ({
    AudioModule: { setAudioModeAsync: audio.setAudioModeAsync },
    createAudioPlayer: (source: unknown) => ({
        volume: 1,
        play() {
            audio.played.push(source);
            audio.volumes.push(this.volume);
        },
        pause: () => {},
        remove: () => {},
        addListener: () => ({ remove() {} }),
    }),
}));

// The Android quiet-mode reader is a local native module.
const quietMode = vi.hoisted(() => ({ active: false }));
vi.mock('expo-modules-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    const requireOptional = actual.requireOptionalNativeModule as (name: string) => unknown;
    return {
        ...actual,
        requireOptionalNativeModule: (name: string) => (name === 'HappierQuietMode'
            ? { isQuietModeActive: () => quietMode.active }
            : requireOptional(name)),
    };
});

const failure: SessionRuntimeIssueV1 = {
    v: 1,
    scope: 'primary_session',
    status: 'failed',
    code: 'provider_error',
    source: 'provider_session_error',
    occurredAt: 5_000,
};

function putSession(session: ReturnType<typeof createSessionFixture>): void {
    const state = getStorage().getState();
    getStorage().setState({ sessions: { ...state.sessions, [session.id]: session } });
}

async function flushPlayback(): Promise<void> {
    // Playback starts after the audio module loads asynchronously.
    await act(async () => { await vi.runAllTimersAsync(); });
}

describe('SoundEffectsRuntime', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        getStorage().setState(initialStorageState, true);
        Platform.OS = 'android';
        quietMode.active = false;
        audio.played.length = 0;
        audio.volumes.length = 0;
        getStorage().getState().applyLocalSettings({ soundEffectsEnabled: true });
    });

    afterEach(async () => {
        clearActiveViewingSessionId('focused');
        AppState.currentState = initialAppState;
        vi.unstubAllGlobals();
        getStorage().setState(initialStorageState, true);
        const { resetActivityLocalNotificationRuntimeForTests } = await import('@/activity/notifications/runtime/activityLocalNotificationBus');
        resetActivityLocalNotificationRuntimeForTests();
        vi.useRealTimers();
    });

    it.each(['android', 'web'] as const)('silences only the focused session while the app is active on %s', async (platform) => {
        const running = createSessionFixture({ id: 'focused', latestTurnId: 'turn-1', latestTurnStatus: 'in_progress' });
        putSession(running);
        setActiveViewingSessionId(running.id);
        Platform.OS = platform;
        let windowFocused = true;
        if (platform === 'web') vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => windowFocused });
        AppState.currentState = 'active';
        getStorage().getState().applyLocalSettings({ soundEffectsSuppressFocusedSession: true });
        const { SoundEffectsRuntime } = await import('./SoundEffectsRuntime');
        const { notifyActivityAgentRequest } = await import('@/activity/notifications/runtime/activityLocalNotificationBus');
        const screen = await renderScreen(<SoundEffectsRuntime />);
        const request = (sessionId: string, requestId: string) => notifyActivityAgentRequest({
            sessionId, requestId, requestKind: 'permission', toolName: 'Bash', toolArgs: {},
        });
        const attention = SOUND_EFFECT_SOURCES['sound_electro_swell-taps'];

        await act(async () => { request(running.id, 'focused-active'); });
        await flushPlayback();
        expect(audio.played).toEqual([]);

        await act(async () => { putSession({ ...running, latestTurnStatus: 'completed' }); });
        await flushPlayback();
        expect(audio.played).toEqual([]);

        await act(async () => { request('other', 'other-active'); });
        await flushPlayback();
        expect(audio.played).toEqual([attention]);

        await act(async () => {
            AppState.currentState = 'background';
            windowFocused = false;
            request(running.id, 'focused-background');
        });
        await flushPlayback();
        expect(audio.played).toEqual([attention, attention]);

        await act(async () => {
            AppState.currentState = 'active';
            windowFocused = true;
            clearActiveViewingSessionId(running.id);
            request(running.id, 'formerly-focused');
        });
        await flushPlayback();
        expect(audio.played).toEqual([attention, attention, attention]);

        await act(async () => {
            setActiveViewingSessionId(running.id);
            getStorage().getState().applyLocalSettings({ soundEffectsSuppressFocusedSession: false });
            request(running.id, 'focused-opt-out');
        });
        await flushPlayback();
        expect(audio.played).toEqual([attention, attention, attention, attention]);
        await act(async () => { screen.tree.unmount(); });
    });

    it('stays silent until sound effects are switched on for this device', async () => {
        getStorage().getState().applyLocalSettings({ soundEffectsEnabled: false });
        const { SoundEffectsRuntime } = await import('./SoundEffectsRuntime');
        const { notifyActivityAgentRequest, notifyActivityReady } = await import('@/activity/notifications/runtime/activityLocalNotificationBus');
        const screen = await renderScreen(<SoundEffectsRuntime />);

        await act(async () => {
            notifyActivityReady('session-1', [], 1);
            notifyActivityAgentRequest({ sessionId: 'session-1', requestId: 'r1', requestKind: 'permission', toolName: 'Bash', toolArgs: {} });
        });
        await flushPlayback();

        expect(audio.played).toEqual([]);
        await act(async () => { screen.tree.unmount(); });
    });

    it('plays the chosen attention and success sounds', async () => {
        getStorage().getState().applyLocalSettings({ soundEffectsSuccessSound: 'sound_electro_pop1' });
        const running = createSessionFixture({ id: 'session-2', latestTurnId: 'turn-2', latestTurnStatus: 'in_progress' });
        putSession(running);
        const { SoundEffectsRuntime } = await import('./SoundEffectsRuntime');
        const { notifyActivityAgentRequest, notifyActivityReady } = await import('@/activity/notifications/runtime/activityLocalNotificationBus');
        const screen = await renderScreen(<SoundEffectsRuntime />);

        await act(async () => {
            notifyActivityAgentRequest({ sessionId: 'session-1', requestId: 'r1', requestKind: 'user_action', toolName: 'AskUserQuestion', toolArgs: {} });
        });
        await flushPlayback();
        expect(audio.played).toEqual([SOUND_EFFECT_SOURCES['sound_electro_swell-taps']]);

        await act(async () => { notifyActivityReady('session-2', [], 7); });
        await flushPlayback();
        expect(audio.played).toEqual([SOUND_EFFECT_SOURCES['sound_electro_swell-taps']]);

        await act(async () => { putSession({ ...running, latestTurnStatus: 'completed' }); });
        await flushPlayback();
        expect(audio.played).toEqual([
            SOUND_EFFECT_SOURCES['sound_electro_swell-taps'],
            SOUND_EFFECT_SOURCES.sound_electro_pop1,
        ]);
        await act(async () => { screen.tree.unmount(); });
    });

    it('mutes one event independently and applies the shared volume to the other sounds', async () => {
        const running = createSessionFixture({ latestTurnId: 'turn-1', latestTurnStatus: 'in_progress' });
        putSession(running);
        getStorage().getState().applyLocalSettings({ soundEffectsAttentionSound: 'none', soundEffectsVolumePercent: 35 });
        const { SoundEffectsRuntime } = await import('./SoundEffectsRuntime');
        const { notifyActivityAgentRequest } = await import('@/activity/notifications/runtime/activityLocalNotificationBus');
        const screen = await renderScreen(<SoundEffectsRuntime />);

        await act(async () => {
            notifyActivityAgentRequest({ sessionId: running.id, requestId: 'r1', requestKind: 'permission', toolName: 'Bash', toolArgs: {} });
            putSession({ ...running, latestTurnStatus: 'completed' });
        });
        await flushPlayback();
        expect(audio.played).toEqual([SOUND_EFFECT_SOURCES['sound_electro_windows-ish1']]);
        expect(audio.volumes).toEqual([0.35]);

        await act(async () => {
            getStorage().getState().applyLocalSettings({ soundEffectsVolumePercent: 0 });
            putSession({ ...running, latestTurnId: 'turn-2' });
            putSession({ ...running, latestTurnId: 'turn-2', latestTurnStatus: 'completed' });
        });
        await flushPlayback();
        expect(audio.played).toEqual([SOUND_EFFECT_SOURCES['sound_electro_windows-ish1']]);
        await act(async () => { screen.tree.unmount(); });
    });

    it('plays the error sound instead of success when a turn ends in failure', async () => {
        putSession(createSessionFixture({ id: 'session-1', thinking: true, latestTurnStatus: 'in_progress' }));
        const { SoundEffectsRuntime } = await import('./SoundEffectsRuntime');
        const { notifyActivityReady } = await import('@/activity/notifications/runtime/activityLocalNotificationBus');
        const screen = await renderScreen(<SoundEffectsRuntime />);

        // The ready event and the failed turn status arrive separately, in either order.
        await act(async () => { notifyActivityReady('session-1', [], 3); });
        await flushPlayback();
        expect(audio.played).toEqual([]);
        await act(async () => {
            putSession(createSessionFixture({
                id: 'session-1',
                thinking: false,
                latestTurnStatus: 'failed',
                lastRuntimeIssue: failure,
            }));
        });
        await flushPlayback();
        expect(audio.played).toEqual([SOUND_EFFECT_SOURCES.sound_electro_158]);

        putSession(createSessionFixture({ id: 'session-2', thinking: true }));
        await act(async () => {
            putSession(createSessionFixture({
                id: 'session-2',
                latestTurnStatus: 'failed',
                lastRuntimeIssue: { ...failure, occurredAt: 6_000 },
            }));
        });
        // The ready event may also trail the failure.
        await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
        await act(async () => { notifyActivityReady('session-2', [], 4); });
        await flushPlayback();

        expect(audio.played).toEqual([SOUND_EFFECT_SOURCES.sound_electro_158, SOUND_EFFECT_SOURCES.sound_electro_158]);
        await act(async () => { screen.tree.unmount(); });
    });

    it('plays attention while a question is pending and waits for the resumed work to finish', async () => {
        const running = createSessionFixture({
            active: true,
            latestTurnId: 'question-turn',
            latestTurnStatus: 'in_progress',
        });
        putSession(running);
        const { SoundEffectsRuntime } = await import('./SoundEffectsRuntime');
        const { notifyActivityAgentRequest, notifyActivityReady } = await import('@/activity/notifications/runtime/activityLocalNotificationBus');
        const screen = await renderScreen(<SoundEffectsRuntime />);

        await act(async () => {
            putSession({ ...running, pendingUserActionRequestCount: 1 });
            notifyActivityAgentRequest({ sessionId: running.id, requestId: 'q1', requestKind: 'user_action', toolName: 'AskUserQuestion', toolArgs: {} });
            notifyActivityReady(running.id, [], 7);
            putSession({ ...running, pendingUserActionRequestCount: 1, latestTurnStatus: 'completed' });
        });
        await flushPlayback();
        const attention = SOUND_EFFECT_SOURCES['sound_electro_swell-taps'];
        expect(audio.played).toEqual([attention]);

        await act(async () => {
            putSession({ ...running, pendingUserActionRequestCount: 0, latestTurnStatus: 'completed' });
            putSession({ ...running, pendingUserActionRequestCount: 0, latestTurnId: 'follow-up', latestTurnStatus: 'in_progress' });
        });
        await flushPlayback();
        expect(audio.played).toEqual([attention]);

        await act(async () => {
            putSession({ ...running, latestTurnId: 'follow-up', latestTurnStatus: 'completed' });
        });
        await flushPlayback();
        expect(audio.played).toEqual([attention, SOUND_EFFECT_SOURCES['sound_electro_windows-ish1']]);

        // Late ready markers and repeated status snapshots cannot replay the same completion.
        await act(async () => {
            notifyActivityReady(running.id, [], 12);
            putSession({ ...running, seq: 13, latestTurnId: 'follow-up', latestTurnStatus: 'completed' });
        });
        await flushPlayback();
        expect(audio.played).toEqual([attention, SOUND_EFFECT_SOURCES['sound_electro_windows-ish1']]);
        await act(async () => { screen.tree.unmount(); });
    });

    it('uses live list-row outcomes for hidden sessions and stays silent on cancellation', async () => {
        const running = createSessionFixture({ latestTurnId: 'turn-1', latestTurnStatus: 'in_progress' });
        putSession(running);
        const updateListRow = (session: typeof running) => {
            getStorage().setState({ sessionListRenderables: { [session.id]: buildSessionListRenderableFromSession(session) } });
        };
        updateListRow(running);
        const { SoundEffectsRuntime } = await import('./SoundEffectsRuntime');
        const screen = await renderScreen(<SoundEffectsRuntime />);

        await act(async () => { updateListRow({ ...running, latestTurnStatus: 'cancelled' }); });
        await flushPlayback();
        expect(audio.played).toEqual([]);

        const nextTurn = { ...running, latestTurnId: 'turn-2' };
        await act(async () => {
            updateListRow(nextTurn);
            updateListRow({ ...nextTurn, latestTurnStatus: 'completed' });
        });
        await flushPlayback();
        expect(audio.played).toEqual([SOUND_EFFECT_SOURCES['sound_electro_windows-ish1']]);
        await act(async () => { screen.tree.unmount(); });
    });

    it('does not replay failures that were already present when the app started', async () => {
        putSession(createSessionFixture({ id: 'session-1', latestTurnStatus: 'failed', lastRuntimeIssue: failure }));
        const { SoundEffectsRuntime } = await import('./SoundEffectsRuntime');
        const screen = await renderScreen(<SoundEffectsRuntime />);

        await act(async () => {
            putSession(createSessionFixture({ id: 'session-1', latestTurnStatus: 'failed', lastRuntimeIssue: failure, seq: 2 }));
        });
        await flushPlayback();
        expect(audio.played).toEqual([]);

        await act(async () => {
            putSession(createSessionFixture({
                id: 'session-1',
                latestTurnStatus: 'failed',
                lastRuntimeIssue: { ...failure, occurredAt: 9_000 },
                seq: 3,
            }));
        });
        await flushPlayback();
        expect(audio.played).toEqual([SOUND_EFFECT_SOURCES.sound_electro_158]);
        await act(async () => { screen.tree.unmount(); });
    });

    it('plays the resume sound only after provider activity proves a usage-limit resume', async () => {
        const usageLimit: SessionRuntimeIssueV1 = { ...failure, code: 'usage_limit', source: 'usage_limit' };
        // Limits are often hours long, so the app may only learn of the block on startup.
        const limitedFailure = createSessionFixture({
            id: 'limited',
            latestTurnStatus: 'failed',
            lastRuntimeIssue: usageLimit,
            meaningfulActivityAt: failure.occurredAt,
            latestTurnStatusObservedAt: failure.occurredAt,
        });
        putSession(limitedFailure);
        putSession(createSessionFixture({ id: 'crashed', latestTurnStatus: 'failed', lastRuntimeIssue: failure }));
        const { SoundEffectsRuntime } = await import('./SoundEffectsRuntime');
        const screen = await renderScreen(<SoundEffectsRuntime />);

        await act(async () => {
            putSession(createSessionFixture({ id: 'crashed', latestTurnStatus: 'failed', lastRuntimeIssue: failure, thinking: true }));
        });
        await flushPlayback();
        expect(audio.played).toEqual([]);

        await act(async () => {
            putSession({ ...limitedFailure, thinking: true });
        });
        await act(async () => {
            putSession({ ...limitedFailure, latestTurnStatus: 'in_progress', thinking: true });
        });
        await flushPlayback();
        expect(audio.played).toEqual([]);

        const clearedIssueResume = {
            ...limitedFailure,
            latestTurnStatus: 'in_progress' as const,
            lastRuntimeIssue: null,
            thinking: true,
        };
        await act(async () => { putSession(clearedIssueResume); });
        await flushPlayback();
        expect(audio.played).toEqual([]);

        await act(async () => {
            putSession({
                ...clearedIssueResume,
                meaningfulActivityAt: failure.occurredAt + 2_000,
            });
        });
        await flushPlayback();
        expect(audio.played).toEqual([SOUND_EFFECT_SOURCES.sound_electro_pop1]);
        await act(async () => { screen.tree.unmount(); });
    });

    it('obeys Do Not Disturb and silent ringer modes on Android', async () => {
        quietMode.active = true;
        const { SoundEffectsRuntime } = await import('./SoundEffectsRuntime');
        const { notifyActivityAgentRequest } = await import('@/activity/notifications/runtime/activityLocalNotificationBus');
        const screen = await renderScreen(<SoundEffectsRuntime />);

        await act(async () => {
            notifyActivityAgentRequest({ sessionId: 'session-1', requestId: 'r1', requestKind: 'permission', toolName: 'Bash', toolArgs: {} });
        });
        await flushPlayback();

        expect(audio.played).toEqual([]);
        await act(async () => { screen.tree.unmount(); });
    });
});
