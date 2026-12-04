import * as React from 'react';
import { Platform } from 'react-native';

import { subscribeActivityLocalNotifications } from '@/activity/notifications/runtime/activityLocalNotificationBus';
import { getActiveViewingSessionId } from '@/sync/domains/session/activeViewingSession';
import { storage, useLocalSetting } from '@/sync/domains/state/storage';
import { isHostActivelyViewed, isRuntimeActive } from '@/utils/runtime/isRuntimeActive';
import { fireAndForget } from '@/utils/system/fireAndForget';

import { createSessionSoundWatcher } from './createSessionSoundWatcher';
import { playSoundEffect } from './playSoundEffect';
import type { SoundEffectEvent } from './soundEffectCatalog';

const SOUND_SETTING_KEYS = {
    error: 'soundEffectsErrorSound',
    attention: 'soundEffectsAttentionSound',
    success: 'soundEffectsSuccessSound',
    resume: 'soundEffectsResumeSound',
} as const;

function play(sessionId: string, event: SoundEffectEvent): void {
    const settings = storage.getState().localSettings;
    if (
        settings.soundEffectsSuppressFocusedSession
        && getActiveViewingSessionId() === sessionId
        && (Platform.OS === 'web' ? isHostActivelyViewed() : isRuntimeActive())
    ) return;

    fireAndForget(playSoundEffect(settings[SOUND_SETTING_KEYS[event]], settings.soundEffectsVolumePercent), {
        tag: `SoundEffectsRuntime.${event}`,
    });
}

/**
 * Plays this device's sound effects: error when a session fails (red), attention when it asks for
 * approval or input (yellow), success when a turn finishes (green), and resume when a session
 * continues on its own after a usage limit. Request events come from the activity notification
 * bus that also drives local notifications. Turn outcomes and resumes come from the session
 * records, since a ready event can arrive before the outcome is known.
 */
export function SoundEffectsRuntime(): null {
    const enabled = useLocalSetting('soundEffectsEnabled');

    React.useEffect(() => {
        if (!enabled) return undefined;

        const watcher = createSessionSoundWatcher((sessionId, event) => {
            switch (event) {
                case 'completed':
                    play(sessionId, 'success');
                    break;
                case 'failed':
                    play(sessionId, 'error');
                    break;
                case 'resumedAfterUsageLimit':
                    play(sessionId, 'resume');
                    break;
            }
        });
        watcher.observe(storage.getState(), false);
        const unsubscribeStore = storage.subscribe((state) => watcher.observe(state, true));

        const unsubscribeBus = subscribeActivityLocalNotifications((event) => {
            if (event.kind === 'agent-request') play(event.sessionId, 'attention');
        });

        return () => {
            unsubscribeStore();
            unsubscribeBus();
        };
    }, [enabled]);

    return null;
}
