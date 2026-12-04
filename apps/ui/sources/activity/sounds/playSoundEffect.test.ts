import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';

vi.mock('react-native', async () => {
    const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
    return createReactNativeWebMock({ Platform: { OS: 'ios' } });
});

type StatusListener = (status: Record<string, unknown>) => void;

// expo-audio is the native playback boundary: it owns the player and reports its status.
const audio = vi.hoisted(() => ({
    listener: null as StatusListener | null,
    removed: 0,
    active: 0,
    peakActive: 0,
    starts: 0,
    pauses: 0,
}));
vi.mock('expo-audio', () => ({
    AudioModule: { setAudioModeAsync: async () => {} },
    createAudioPlayer: () => {
        let playing = false;
        return {
            play: () => {
                playing = true;
                audio.starts += 1;
                audio.active += 1;
                audio.peakActive = Math.max(audio.peakActive, audio.active);
            },
            pause: () => {
                audio.pauses += 1;
                if (playing) audio.active -= 1;
                playing = false;
            },
            remove: () => {
                audio.removed += 1;
                if (playing) audio.active -= 1;
                playing = false;
            },
            addListener: (_event: string, listener: StatusListener) => {
                audio.listener = listener;
                return { remove() {} };
            },
        };
    },
}));

describe('playSoundEffect', () => {
    beforeEach(() => {
        audio.listener = null;
        audio.removed = 0;
        audio.active = 0;
        audio.peakActive = 0;
        audio.starts = 0;
        audio.pauses = 0;
    });

    it('replaces a playing cue and coalesces a burst without layering the audio', async () => {
        Platform.OS = 'web';
        const { playSoundEffect } = await import('./playSoundEffect');
        await playSoundEffect('sound_electro_windows-ish1', 100);
        const firstListener = audio.listener;

        await playSoundEffect('sound_electro_windows-ish1', 100);
        expect(audio.peakActive).toBe(1);
        expect(audio.starts).toBe(2);
        expect(audio.pauses).toBe(1);
        firstListener?.({ didJustFinish: true });
        expect(audio.active).toBe(1);
        audio.listener?.({ didJustFinish: true });
        expect(audio.active).toBe(0);

        await Promise.all([
            playSoundEffect('sound_electro_windows-ish1', 100),
            playSoundEffect('sound_electro_windows-ish1', 100),
            playSoundEffect('sound_electro_windows-ish1', 100),
        ]);
        expect(audio.starts).toBe(3);
        expect(audio.peakActive).toBe(1);
        audio.listener?.({ didJustFinish: true });
        expect(audio.active).toBe(0);
    });

    it.each([
        ['ios', { playbackState: 'failed' }],
        ['android', { playbackState: 'idle' }],
    ] as const)('frees the player once when playback fails before finishing on %s', async (platform, failure) => {
        Platform.OS = platform;
        const { playSoundEffect } = await import('./playSoundEffect');
        if (platform === 'android') {
            const core = await import('expo-modules-core');
            vi.spyOn(core, 'requireOptionalNativeModule').mockReturnValue({ isQuietModeActive: () => false });
        }

        await playSoundEffect('sound_electro_pop1', 100);
        audio.listener?.({ playbackState: 'buffering' });
        expect(audio.removed).toBe(0);

        audio.listener?.(failure);
        expect(audio.removed).toBe(1);
        // A later terminal status does not free it again.
        audio.listener?.({ didJustFinish: true });
        expect(audio.removed).toBe(1);
    });
});
