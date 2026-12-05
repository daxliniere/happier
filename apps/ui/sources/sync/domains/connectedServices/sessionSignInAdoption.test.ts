import { afterEach, describe, expect, it, vi } from 'vitest';

import { beginSessionSignIn, recordSignedInProfile, takeSignedInProfile } from './sessionSignInAdoption';

const profile = { serviceId: 'antigravity', profileId: 'work' };

describe('sessionSignInAdoption', () => {
    afterEach(() => vi.useRealTimers());

    it('hands a sign-in started from a session back to that session once', () => {
        beginSessionSignIn('a');
        recordSignedInProfile(profile);

        expect(takeSignedInProfile('b')).toBeNull();
        expect(takeSignedInProfile('a')).toEqual(profile);
        expect(takeSignedInProfile('a')).toBeNull();
    });

    it('ignores sign-in started elsewhere, after the owner came back, or long afterwards', () => {
        recordSignedInProfile(profile);
        expect(takeSignedInProfile('a')).toBeNull();

        beginSessionSignIn('a');
        expect(takeSignedInProfile('a')).toBeNull();
        recordSignedInProfile(profile);
        expect(takeSignedInProfile('a')).toBeNull();

        vi.useFakeTimers();
        beginSessionSignIn('a');
        vi.advanceTimersByTime(16 * 60 * 1000);
        recordSignedInProfile(profile);
        expect(takeSignedInProfile('a')).toBeNull();
    });
});
