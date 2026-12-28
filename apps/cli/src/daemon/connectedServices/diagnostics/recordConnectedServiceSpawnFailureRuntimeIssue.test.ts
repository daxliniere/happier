import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CONNECTED_SERVICE_UX_DIAGNOSTIC_CODES,
  SPAWN_SESSION_ERROR_CODES,
  isConnectedServiceUxDiagnosticSpawnErrorDetail,
  type SessionTurnMutationV1,
} from '@happier-dev/protocol';

import { buildConnectedServiceUxDiagnostic } from './connectedServiceUxDiagnostics';
import { buildConnectedServiceDiagnosticSpawnValidationErrorResult } from './buildConnectedServiceDiagnosticSpawnErrorResult';
import {
  recordConnectedServiceSpawnFailureRuntimeIssue,
  resetConnectedServiceSpawnFailureIssueDedupeForTests,
} from './recordConnectedServiceSpawnFailureRuntimeIssue';

const axiosPostMock = vi.fn(async (..._args: unknown[]) => ({ data: { success: true, applied: true } }));

vi.mock('axios', () => ({
  default: {
    post: (...args: unknown[]) => axiosPostMock(...args),
  },
}));

vi.mock('@/configuration', () => ({
  configuration: { sessionControlHttpTimeoutMs: 1_000 },
}));

vi.mock('@/session/transport/http/serverHttpBaseUrl', () => ({
  resolveServerHttpBaseUrl: () => 'https://server.test',
}));

vi.mock('@/ui/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    infoFile: vi.fn(),
  },
}));

function buildProfileMissingSpawnError() {
  return buildConnectedServiceDiagnosticSpawnValidationErrorResult({
    errorMessage: CONNECTED_SERVICE_UX_DIAGNOSTIC_CODES.connectedServiceProfileMissing,
    uxDiagnostic: buildConnectedServiceUxDiagnostic({
      code: CONNECTED_SERVICE_UX_DIAGNOSTIC_CODES.connectedServiceProfileMissing,
      failurePhase: 'materialization',
      source: 'spawn_resume',
      agentId: 'claude',
      serviceId: 'claude-subscription',
      profileId: 'Claude2',
      retryable: false,
      diagnostics: { reason: 'profile_missing' },
    }),
  });
}

function postedMutations(): SessionTurnMutationV1[] {
  return axiosPostMock.mock.calls.map((call) => call[1] as SessionTurnMutationV1);
}

describe('recordConnectedServiceSpawnFailureRuntimeIssue', () => {
  beforeEach(() => {
    axiosPostMock.mockClear();
    resetConnectedServiceSpawnFailureIssueDedupeForTests();
  });

  it('persists the diagnostic as a session-owned failed turn so clients can show the reason', async () => {
    const result = buildProfileMissingSpawnError();
    expect(isConnectedServiceUxDiagnosticSpawnErrorDetail(result.errorDetail)).toBe(true);

    await recordConnectedServiceSpawnFailureRuntimeIssue({
      token: 'token-1',
      sessionId: 'sess_1',
      result,
    });

    expect(axiosPostMock).toHaveBeenCalledTimes(2);
    const [beginCall, failCall] = axiosPostMock.mock.calls;
    expect(beginCall?.[0]).toBe('https://server.test/v1/sessions/sess_1/turns/mutations');
    expect(beginCall?.[2]).toMatchObject({
      headers: expect.objectContaining({ Authorization: 'Bearer token-1' }),
    });

    const [begin, fail] = postedMutations();
    expect(begin).toMatchObject({
      v: 1,
      sessionId: 'sess_1',
      action: 'begin',
      provider: 'claude',
    });
    expect(fail).toMatchObject({
      v: 1,
      sessionId: 'sess_1',
      action: 'fail',
      turnId: begin?.turnId,
      provider: 'claude',
    });
    expect(fail?.action === 'fail' ? fail.issue : null).toMatchObject({
      v: 1,
      scope: 'primary_session',
      status: 'failed',
      code: 'connected_service_profile_missing',
      source: 'auth_error',
      provider: 'claude',
    });
  });

  it('ignores spawn errors without a connected-service diagnostic', async () => {
    await recordConnectedServiceSpawnFailureRuntimeIssue({
      token: 'token-1',
      sessionId: 'sess_1',
      result: {
        type: 'error',
        errorCode: SPAWN_SESSION_ERROR_CODES.SPAWN_FAILED,
        errorMessage: 'boom',
      },
    });

    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('dedupes repeated refusals for the same session and account inside the window', async () => {
    const result = buildProfileMissingSpawnError();

    await recordConnectedServiceSpawnFailureRuntimeIssue({ token: 'token-1', sessionId: 'sess_1', result });
    await recordConnectedServiceSpawnFailureRuntimeIssue({ token: 'token-1', sessionId: 'sess_1', result });

    expect(axiosPostMock).toHaveBeenCalledTimes(2);

    await recordConnectedServiceSpawnFailureRuntimeIssue({ token: 'token-1', sessionId: 'sess_2', result });
    expect(axiosPostMock).toHaveBeenCalledTimes(4);
  });

  it('does not throw when the mutation transport fails', async () => {
    axiosPostMock.mockRejectedValueOnce(new Error('offline'));

    await expect(recordConnectedServiceSpawnFailureRuntimeIssue({
      token: 'token-1',
      sessionId: 'sess_1',
      result: buildProfileMissingSpawnError(),
    })).resolves.toBeUndefined();
  });
});
