import {
    CONNECTED_SERVICE_UX_DIAGNOSTIC_CODES,
    type ConnectedServiceUxDiagnosticCodeV1,
    type SessionRuntimeIssueV1,
} from '@happier-dev/protocol';

import type { TranslationKey } from '@/text';

export type SessionStartBlockedNotice = Readonly<{
    bodyKey: Extract<TranslationKey, `connectedServices.diagnostics.body.${ConnectedServiceUxDiagnosticCodeV1}`>;
    bodyParams: Readonly<{ reason: string; agentId: string }>;
}>;

const DIAGNOSTIC_CODES: ReadonlySet<string> = new Set(Object.values(CONNECTED_SERVICE_UX_DIAGNOSTIC_CODES));

/**
 * Why a stopped Session cannot start again, when the daemon recorded a connected
 * account refusal for it. Without this, queued input reads as waiting for a
 * reconnect that can never happen until the reader changes the account.
 */
export function resolveSessionStartBlockedNotice(session: Readonly<{
    active?: boolean;
    latestTurnStatus?: string | null;
    lastRuntimeIssue?: SessionRuntimeIssueV1 | null;
}> | null | undefined): SessionStartBlockedNotice | null {
    if (!session || session.active === true || session.latestTurnStatus !== 'failed') return null;
    const issue = session.lastRuntimeIssue;
    const code = issue?.code;
    if (!code || !DIAGNOSTIC_CODES.has(code)) return null;
    return {
        bodyKey: `connectedServices.diagnostics.body.${code as ConnectedServiceUxDiagnosticCodeV1}`,
        bodyParams: { reason: code, agentId: issue.provider ?? 'provider' },
    };
}
