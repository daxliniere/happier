import { createHash } from 'node:crypto';

import { projectSessionMetadataForWire, type SessionStoredMessageContent } from '@happier-dev/protocol';

import type { Credentials } from '@/persistence';
import type { RawSessionRecord } from '@/session/transport/http/sessionsHttp';
import { commitSessionStoredMessage, fetchSessionById, patchSessionMetadata, type SessionHistoryMessage } from '@/session/transport/http/sessionsHttp';
import { isPermanentRequestStatus, readHttpStatus } from '@/api/client/httpStatusError';
import {
  encryptStoredSessionPayload,
  resolveSessionEncryptionContextFromCredentials,
  resolveSessionStoredContentEncryptionMode,
} from '@/session/transport/encryption/sessionEncryptionContext';
import type { LoadedLinkedDirectSession } from '@/api/directSessions/takeover/loadLinkedDirectSession';
import type { DirectTranscriptRawMessageV1 } from '@happier-dev/protocol';
import { getDirectSessionProviderOps } from '@/backends/catalog';
import { DirectSessionsProviderUnavailableError } from '@/backends/directSessions/providerOps';
import { adoptDirectSessionMediaForImport } from './adoptDirectSessionMediaForImport';
import {
  loadDirectSessionTranscriptItems,
  type DirectTranscriptImportPage,
} from './loadDirectSessionTranscriptItems';

function sha256(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function resolvePageMaxBytes(): number {
  const raw = Number.parseInt(String(process.env.HAPPIER_DIRECT_SESSIONS_PAGE_MAX_BYTES ?? ''), 10);
  const configured = Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : 512_000;
  return Math.max(1024, Math.min(10 * 1024 * 1024, configured));
}

function resolvePageMaxItems(): number {
  const raw = Number.parseInt(String(process.env.HAPPIER_DIRECT_SESSIONS_PAGE_MAX_ITEMS ?? ''), 10);
  const configured = Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : 200;
  return Math.max(1, Math.min(5000, configured));
}

function makeImportLocalId(params: Readonly<{
  providerId: string;
  remoteSessionId: string;
  directItemId: string;
}>): string {
  const digest = sha256(`${params.providerId}:${params.remoteSessionId}:${params.directItemId}`).slice(0, 24);
  return `direct-import:v1:${params.providerId}:${digest}`;
}

async function loadDirectTranscriptPage(params: Readonly<{
  linked: LoadedLinkedDirectSession;
  cursor?: string;
  maxBytes: number;
  maxItems: number;
}>): Promise<DirectTranscriptImportPage> {
  const providerOps = await getDirectSessionProviderOps(params.linked.providerId);
  if (!providerOps.pageTranscript) {
    throw new DirectSessionsProviderUnavailableError(
      `Agent '${params.linked.providerId}' does not expose a readable transcript for this source.`,
    );
  }
  return await providerOps.pageTranscript({
    source: params.linked.source,
    remoteSessionId: params.linked.remoteSessionId,
    direction: 'older',
    cursor: params.cursor,
    maxBytes: params.maxBytes,
    maxItems: params.maxItems,
  });
}

async function loadAllDirectTranscriptItems(params: Readonly<{
  linked: LoadedLinkedDirectSession;
  signal?: AbortSignal;
}>): Promise<DirectTranscriptRawMessageV1[]> {
  const pageMaxBytes = resolvePageMaxBytes();
  const pageMaxItems = resolvePageMaxItems();
  return await loadDirectSessionTranscriptItems({
    signal: params.signal,
    readPage: async (cursor) => await loadDirectTranscriptPage({
      linked: params.linked,
      cursor,
      maxBytes: pageMaxBytes,
      maxItems: pageMaxItems,
    }),
  });
}

function buildStoredMessageContent(params: Readonly<{
  rawSession: RawSessionRecord;
  credentials: Credentials;
  raw: Record<string, unknown>;
}>): SessionStoredMessageContent {
  const mode = resolveSessionStoredContentEncryptionMode(params.rawSession);
  if (mode === 'plain') {
    return { t: 'plain', v: params.raw };
  }

  const ctx = resolveSessionEncryptionContextFromCredentials(params.credentials, params.rawSession);
  return {
    t: 'encrypted',
    c: encryptStoredSessionPayload({
      mode: 'e2ee',
      ctx,
      payload: params.raw,
    }),
  };
}

export async function importDirectSessionTranscript(params: Readonly<{
  linked: LoadedLinkedDirectSession;
  credentials: Credentials;
  sessionId: string;
  workingDirectory?: string;
  conversion?: Readonly<{ metadata: Record<string, unknown>; onCommit: () => void }>;
  signal?: AbortSignal;
  onProgress?: (progress: Readonly<{ importedCount: number; totalCount: number }>) => void;
}>): Promise<Readonly<{ importedCount: number }>> {
  const items = await loadAllDirectTranscriptItems({ linked: params.linked, signal: params.signal });
  let importedCount = 0;
  params.onProgress?.({ importedCount, totalCount: items.length });
  const workingDirectory = typeof params.workingDirectory === 'string' && params.workingDirectory.trim().length > 0
    ? params.workingDirectory.trim()
    : params.linked.sessionPath;

  const messages: SessionHistoryMessage[] = [];
  const rollback: Array<() => Promise<void>> = [];
  const prepareMessage = async (item: DirectTranscriptRawMessageV1): Promise<SessionHistoryMessage> => {
    params.signal?.throwIfAborted();
    const raw = await adoptDirectSessionMediaForImport({
      raw: item.raw,
      sessionId: params.sessionId,
      messageLocalId: item.localId ?? item.id,
      workingDirectory,
      onAdopt: params.conversion ? cleanup => rollback.push(cleanup) : undefined,
    });
    params.signal?.throwIfAborted();
    const content = buildStoredMessageContent({
      rawSession: params.linked.rawSession,
      credentials: params.credentials,
      raw,
    });

    return {
      content,
      messageRole: item.messageRole ?? undefined,
      localId: makeImportLocalId({
        providerId: params.linked.providerId,
        remoteSessionId: params.linked.remoteSessionId,
        directItemId: item.id,
      }),
    };
  };

  const address = { token: params.credentials.token, sessionId: params.sessionId };
  let safeToRollback = true;
  try {
    for (const item of items) {
      const message = await prepareMessage(item);
      // Bulk history keeps its own dates, so old sessions do not look freshly active.
      if (params.conversion) messages.push({ ...message, ...(item.createdAtMs > 0 ? { createdAt: item.createdAtMs } : {}) });
      else await commitSessionStoredMessage({ ...address, ...message });
      importedCount += 1;
      params.onProgress?.({ importedCount, totalCount: items.length });
    }
    params.signal?.throwIfAborted();
    if (params.conversion && messages.length) {
      const rawSession = params.linked.rawSession;
      const ciphertext = encryptStoredSessionPayload({
        mode: resolveSessionStoredContentEncryptionMode(rawSession),
        ctx: resolveSessionEncryptionContextFromCredentials(params.credentials, rawSession),
        payload: projectSessionMetadataForWire(params.conversion.metadata),
      });
      params.conversion.onCommit();
      const expectedVersion = rawSession.metadataVersion;
      safeToRollback = false;
      const result = await patchSessionMetadata({ ...address, ciphertext, expectedVersion, historyMessages: messages })
        .catch(async error => {
          if (isPermanentRequestStatus(readHttpStatus(error))) {
            safeToRollback = true;
            throw error;
          }
          // A missing acknowledgement is not proof of a rollback. Never remove
          // attachments that may already be referenced by committed messages.
          const current = await fetchSessionById(address).catch(() => null);
          if (current?.metadataVersion === expectedVersion + 1 && current.metadata === ciphertext) return { success: true as const };
          throw error;
        });
      if (!result.success) {
        safeToRollback = true;
        throw new Error('direct_session_link_changed');
      }
    }
    return { importedCount };
  } catch (error) {
    if (safeToRollback) await Promise.allSettled(rollback.map(cleanup => cleanup()));
    throw error;
  }
}
