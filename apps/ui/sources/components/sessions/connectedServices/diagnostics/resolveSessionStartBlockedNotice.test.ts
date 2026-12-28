import { describe, expect, it } from 'vitest';

import { resolveSessionStartBlockedNotice } from './resolveSessionStartBlockedNotice';

const issue = {
    v: 1,
    scope: 'primary_session',
    status: 'failed',
    code: 'connected_service_profile_missing',
    source: 'auth_error',
    occurredAt: 1,
} as const;

describe('resolveSessionStartBlockedNotice', () => {
    it('names the diagnostic for an inactive session whose start was refused', () => {
        expect(resolveSessionStartBlockedNotice({ active: false, latestTurnStatus: 'failed', lastRuntimeIssue: issue }))
            .toMatchObject({ bodyKey: 'connectedServices.diagnostics.body.connected_service_profile_missing' });
    });

    it('stays quiet once the session is running or a later turn superseded the failure', () => {
        expect(resolveSessionStartBlockedNotice({ active: true, latestTurnStatus: 'failed', lastRuntimeIssue: issue })).toBeNull();
        expect(resolveSessionStartBlockedNotice({ active: false, latestTurnStatus: 'completed', lastRuntimeIssue: issue })).toBeNull();
    });

    it('ignores failures that are not connected-account diagnostics', () => {
        expect(resolveSessionStartBlockedNotice({
            active: false,
            latestTurnStatus: 'failed',
            lastRuntimeIssue: { ...issue, code: 'usage_limit' },
        })).toBeNull();
        expect(resolveSessionStartBlockedNotice(null)).toBeNull();
    });
});
