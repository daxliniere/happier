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

/** Leaving the sign-in screens for anywhere but the originating session ends that session's sign-in. */
export function noteSignInNavigation(pathname: string): void {
    if (!pending) return;
    const sessionPath = `/session/${pending.sessionId}`;
    if (pathname === sessionPath || pathname.startsWith(`${sessionPath}/`)) return;
    if (pathname === '/settings/connected-services' || pathname.startsWith('/settings/connected-services/')) return;
    pending = null;
}

function isExpired(startedAtMs: number): boolean {
    return Date.now() - startedAtMs > SIGN_IN_INTENT_TTL_MS;
}

export function recordSignedInProfile(profile: SignedInProfile): void {
    if (!pending || isExpired(pending.startedAtMs)) return;
    pending.signedIn = { serviceId: profile.serviceId, profileId: profile.profileId };
}

/**
 * Called when the session is shown again; this also drops a sign-in that was abandoned. A completed
 * sign-in is kept while the session cannot apply it yet.
 */
export function takeSignedInProfile(sessionId: string, canApply = true): SignedInProfile | null {
    if (pending?.sessionId !== sessionId) return null;
    if (!canApply && pending.signedIn) return null;
    const { signedIn, startedAtMs } = pending;
    pending = null;
    return isExpired(startedAtMs) ? null : signedIn;
}
