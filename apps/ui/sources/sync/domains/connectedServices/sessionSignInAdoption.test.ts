import { afterEach, describe, expect, it, vi } from 'vitest';

import { beginSessionSignIn, noteSignInNavigation, recordSignedInProfile, takeSignedInProfile } from './sessionSignInAdoption';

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

        beginSessionSignIn('a');
        recordSignedInProfile(profile);
        vi.advanceTimersByTime(16 * 60 * 1000);
        expect(takeSignedInProfile('a')).toBeNull();
    });

    it('while it cannot apply, keeps a completed sign-in but drops an abandoned one', () => {
        beginSessionSignIn('a');
        recordSignedInProfile(profile);
        expect(takeSignedInProfile('a', false)).toBeNull();
        expect(takeSignedInProfile('a')).toEqual(profile);

        beginSessionSignIn('a');
        expect(takeSignedInProfile('a', false)).toBeNull();
        recordSignedInProfile(profile);
        expect(takeSignedInProfile('a')).toBeNull();
    });

    it('keeps the sign-in only while the owner stays in its screens', () => {
        beginSessionSignIn('a');
        noteSignInNavigation('/session/a');
        noteSignInNavigation('/settings/connected-services/antigravity');
        noteSignInNavigation('/settings/connected-services/oauth');
        recordSignedInProfile(profile);
        expect(takeSignedInProfile('a')).toEqual(profile);

        beginSessionSignIn('a');
        noteSignInNavigation('/settings');
        noteSignInNavigation('/settings/connected-services');
        recordSignedInProfile(profile);
        expect(takeSignedInProfile('a')).toBeNull();
    });
});
