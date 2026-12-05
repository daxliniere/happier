import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LocalAgentNativeResumeRecordStore } from './agentNativeReturn';
import { recoverLostNativeReturn } from './recoverLostNativeReturn';

const fetchSession = vi.hoisted(() => vi.fn());
const updateMetadata = vi.hoisted(() => vi.fn());
const buildBrief = vi.hoisted(() => vi.fn());
vi.mock('@/session/transport/http/sessionsHttp', () => ({ fetchSessionByIdCompat: fetchSession }));
vi.mock('@/session/metadata/updateSessionMetadataWithRetry', () => ({ updateSessionMetadataWithRetry: updateMetadata }));
vi.mock('./buildSessionAgentTransitionActivationBrief', () => ({ buildSessionAgentTransitionActivationBrief: buildBrief }));

const write = vi.fn(async () => {});
const store: LocalAgentNativeResumeRecordStore = {
  readAgentNativeResumeRecord: async () => ({ identity: { v: 1, vendorResumeId: 'gone' }, departureSeqInclusive: 234 }),
  writeAgentNativeResumeRecord: write,
};
const params = {
  store,
  credentials: { token: 't' } as never,
  sessionId: 's',
  agentId: 'claude' as const,
  vendorResumeId: 'gone',
  reason: 'claude_session_not_in_native_store',
  workspacePath: '/tmp/project',
};

describe('recoverLostNativeReturn', () => {
  let committed: Record<string, unknown> | null;

  beforeEach(() => {
    vi.clearAllMocks();
    committed = null;
    fetchSession.mockResolvedValue({ seq: 508 });
    buildBrief.mockResolvedValue({ status: 'seeded', seedDraft: 'everything', sourceCutoffSeqInclusive: 508 });
    updateMetadata.mockImplementation(async ({ updater }) => {
      committed = updater({ claudeSessionId: 'gone', path: '/tmp/project', replaySeedV1: { seedText: 'delta only' } });
    });
  });

  it('forgets the deleted conversation and replaces the away-only brief with the full history', async () => {
    const metadata = await recoverLostNativeReturn(params);

    expect(buildBrief).toHaveBeenCalledWith(expect.objectContaining({
      transcriptHeadSeqInclusive: 508,
      returningAgentLastSeenSeq: null,
    }));
    expect(metadata).toEqual(committed);
    expect(metadata).not.toHaveProperty('claudeSessionId');
    expect(metadata).toMatchObject({ replaySeedV1: { seedText: 'everything', sourceCutoffSeqInclusive: 508 } });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ identity: null }));
  });

  it('leaves the refusal in place unless a recorded return is proven gone and history is available', async () => {
    await expect(recoverLostNativeReturn({ ...params, reason: 'claude_native_store_unreachable' })).resolves.toBeNull();
    await expect(recoverLostNativeReturn({ ...params, vendorResumeId: 'another' })).resolves.toBeNull();
    buildBrief.mockResolvedValue({ status: 'unavailable' });
    await expect(recoverLostNativeReturn(params)).resolves.toBeNull();

    expect(updateMetadata).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});
