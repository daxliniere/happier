import { fetchSessionByIdCompat } from '@/session/transport/http/sessionsHttp';
import { updateSessionMetadataWithRetry } from '@/session/metadata/updateSessionMetadataWithRetry';
import type { Credentials } from '@/persistence';
import type { AgentId } from '@happier-dev/agents';

import {
  clearMatchingAgentNativeReturnMetadata,
  hasMatchingAgentNativeReturnIdentity,
  invalidateFailedAgentNativeReturnIdentity,
  type LocalAgentNativeResumeRecordStore,
} from './agentNativeReturn';
import { buildSessionAgentTransitionActivationBrief } from './buildSessionAgentTransitionActivationBrief';

/**
 * Reachability answers that mean the conversation itself is gone. Answers about a store that cannot
 * be read or is not shared are left out: the conversation may still be there.
 */
const LOST_CONVERSATION_REASONS: ReadonlySet<string> = new Set([
  'agy_session_state_not_found',
  'claude_session_not_in_native_store',
  'codex_session_file_not_found',
  'gemini_session_file_not_found',
  'pi_session_file_not_found',
]);

export function isLostConversationReason(reason: string): boolean {
  return LOST_CONVERSATION_REASONS.has(reason);
}

/**
 * A native return offers the conversation an Agent left behind, which the provider may have deleted
 * since. When the spawn gate proves it gone, forget it and hand the Agent the full Happier history
 * instead: the original brief carried only what happened while it was away.
 *
 * Returns the committed metadata, or `null` when this is not a lost native return or the history
 * cannot be rebuilt, in which case the refusal stands.
 */
export async function recoverLostNativeReturn(params: Readonly<{
  store: LocalAgentNativeResumeRecordStore;
  credentials: Credentials;
  sessionId: string;
  agentId: AgentId;
  vendorResumeId: string;
  reason: string;
  workspacePath: string;
}>): Promise<Record<string, unknown> | null> {
  if (!isLostConversationReason(params.reason)) return null;
  const identity = {
    store: params.store,
    sessionId: params.sessionId,
    targetAgentId: params.agentId,
    vendorResumeId: params.vendorResumeId,
  };
  if (!await hasMatchingAgentNativeReturnIdentity(identity)) return null;

  const rawSession = await fetchSessionByIdCompat({ token: params.credentials.token, sessionId: params.sessionId });
  if (!rawSession) return null;
  const seed = await buildSessionAgentTransitionActivationBrief({
    credentials: params.credentials,
    sessionId: params.sessionId,
    sourceAgentId: '',
    targetAgentId: params.agentId,
    workspacePath: params.workspacePath,
    departingAgentCurrentView: null,
    transcriptHeadSeqInclusive: typeof rawSession.seq === 'number' ? Math.max(0, Math.floor(rawSession.seq)) : 0,
    returningAgentLastSeenSeq: null,
  });
  if (seed.status === 'unavailable') return null;

  const forget = (metadata: Record<string, unknown>): Record<string, unknown> => {
    const next: Record<string, unknown> = {
      ...clearMatchingAgentNativeReturnMetadata(metadata, identity),
    };
    delete next.replaySeedV1;
    if (seed.status === 'seeded') {
      next.replaySeedV1 = {
        v: 1,
        seedText: seed.seedDraft,
        sourceSessionId: params.sessionId,
        sourceCutoffSeqInclusive: seed.sourceCutoffSeqInclusive,
        createdAtMs: Date.now(),
      };
    }
    return next;
  };

  let committed = {} as Record<string, unknown>;
  await updateSessionMetadataWithRetry({
    token: params.credentials.token,
    credentials: params.credentials,
    sessionId: params.sessionId,
    rawSession,
    updater: (metadata) => {
      committed = forget(metadata as Record<string, unknown>);
      return committed;
    },
    maxAttempts: 6,
  });
  // Only after the metadata no longer names it: until then the record is what permits this recovery.
  await invalidateFailedAgentNativeReturnIdentity(identity);
  return committed;
}
