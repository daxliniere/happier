import { afterEach, describe, expect, it, vi } from 'vitest';

import axios from 'axios';
import { createEnvKeyScope } from '@/testkit/env/envScope';

describe('sessionControl.sessionsHttp message commits', () => {
  let envScope = createEnvKeyScope(['HAPPIER_SERVER_URL']);

  afterEach(() => {
    envScope.restore();
    envScope = createEnvKeyScope(['HAPPIER_SERVER_URL']);
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it.each([undefined, 4])('posts plaintext stored content with metadata precondition %s', async (expectedMetadataVersion) => {
    process.env.HAPPIER_SERVER_URL = 'http://server.example.test';
    vi.resetModules();
    const { commitSessionStoredMessage } = await import('./sessionsHttp');

    const postSpy = vi.spyOn(axios, 'post').mockResolvedValueOnce({
      status: 200,
      data: {
        didWrite: true,
        message: { id: 'msg-1', seq: 7, localId: 'local-1', createdAt: 1234 },
      },
    } as any);

    await expect(
      commitSessionStoredMessage({
        token: 'token-1',
        sessionId: 'sess-1',
        expectedMetadataVersion,
        content: { t: 'plain', v: { type: 'user', text: 'hello' } },
        localId: 'local-1',
      }),
    ).resolves.toMatchObject({ didWrite: true, messageId: 'msg-1', seq: 7, createdAt: 1234 });

    expect(postSpy).toHaveBeenCalledWith(
      'http://server.example.test/v2/sessions/sess-1/messages',
      {
        ...(expectedMetadataVersion === undefined
          ? { content: { t: 'plain', v: { type: 'user', text: 'hello' } } }
          : { history: { expectedMetadataVersion: 4, content: { t: 'plain', v: { type: 'user', text: 'hello' } } } }),
        localId: 'local-1',
      },
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer token-1',
          'Idempotency-Key': 'local-1',
        }),
      }),
    );
  });

  it('wraps ciphertext commits as encrypted stored content', async () => {
    process.env.HAPPIER_SERVER_URL = 'http://server.example.test';
    vi.resetModules();
    const { commitSessionEncryptedMessage } = await import('./sessionsHttp');

    const postSpy = vi.spyOn(axios, 'post').mockResolvedValueOnce({
      status: 200,
      data: {
        didWrite: true,
        message: { id: 'msg-2', seq: 8, localId: 'local-2', createdAt: 5678 },
      },
    } as any);

    await expect(
      commitSessionEncryptedMessage({
        token: 'token-2',
        sessionId: 'sess-2',
        ciphertext: 'ciphertext-abc',
        localId: 'local-2',
      }),
    ).resolves.toMatchObject({ didWrite: true, messageId: 'msg-2', seq: 8, createdAt: 5678 });

    expect(postSpy).toHaveBeenCalledWith(
      'http://server.example.test/v2/sessions/sess-2/messages',
      {
        content: { t: 'encrypted', c: 'ciphertext-abc' },
        localId: 'local-2',
      },
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer token-2',
          'Idempotency-Key': 'local-2',
        }),
      }),
    );
  });
});
