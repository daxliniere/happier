/**
 * Remembers that account sign-in was opened from a particular session, so that session can switch to
 * the account once the owner returns. Sign-in started anywhere else records nothing.
 */
const SIGN_IN_INTENT_TTL_MS = 15 * 60 * 1000;

type SignedInProfile = Readonly<{ serviceId: string; profileId: string }>;

let pending: { sessionId: string; startedAtMs: number; signedIn: SignedInProfile | null } | null = null;

export function beginSessionSignIn(sessionId: string): void {
    pending = { sessionId, startedAtMs: Date.now(), signedIn: null };
}

export function recordSignedInProfile(profile: SignedInProfile): void {
    if (!pending || Date.now() - pending.startedAtMs > SIGN_IN_INTENT_TTL_MS) return;
    pending.signedIn = { serviceId: profile.serviceId, profileId: profile.profileId };
}

/** Called when the session is shown again; this also drops a sign-in that was abandoned. */
export function takeSignedInProfile(sessionId: string): SignedInProfile | null {
    if (pending?.sessionId !== sessionId) return null;
    const { signedIn } = pending;
    pending = null;
    return signedIn;
}
