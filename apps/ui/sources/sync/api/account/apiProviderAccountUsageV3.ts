import type { AuthCredentials } from '@/auth/storage/tokenStorage';
import { connectedServiceFetch } from './connectedServiceNetworkError';
import { HappyError } from '@/utils/errors/errors';
import { backoff } from '@/utils/timing/time';

import {
  ProviderAccountUsageRecordIdSchema,
  PROVIDER_ACCOUNT_SUBSCRIPTION_ACCEPT,
  ProviderAccountUsageSnapshotV1Schema,
  StoredJsonContentEnvelopeSchema,
  type ProviderAccountUsageRecordId,
  type ProviderAccountUsageSnapshotV1,
} from '@happier-dev/protocol';
import { z } from 'zod';

import { ConnectedServiceQuotaReadMetadataSchema, type ConnectedServiceQuotaReadMetadata } from './connectedServiceQuotaReadMetadata';

function extractErrorCode(json: unknown): string | null {
  if (!json || typeof json !== 'object') return null;
  const obj = json as Record<string, unknown>;
  return typeof obj.error === 'string' ? obj.error : null;
}

const ProviderAccountUsageV3ResponseSchema = z.object({
  content: StoredJsonContentEnvelopeSchema,
  subscription: z.unknown().optional(),
  recoveryCreditDetails: z.unknown().optional(),
  // The same refresh lifecycle facts the connected-service quota reads expose.
  metadata: ConnectedServiceQuotaReadMetadataSchema,
});

export async function getProviderAccountUsageSnapshotPlain(
  credentials: AuthCredentials,
  params: Readonly<{ recordId: ProviderAccountUsageRecordId | string }>,
  opts?: Readonly<{ signal?: AbortSignal }>,
): Promise<Readonly<{ snapshot: ProviderAccountUsageSnapshotV1; metadata: ConnectedServiceQuotaReadMetadata }> | null> {
  const recordId = ProviderAccountUsageRecordIdSchema.parse(params.recordId);
  return await backoff(async () => {
    const response = await connectedServiceFetch(
      'getProviderAccountUsageSnapshotPlain',
      `/v3/connect/provider-account-usage/${encodeURIComponent(recordId)}`,
      {
        method: 'GET',
        signal: opts?.signal,
        headers: {
          Authorization: `Bearer ${credentials.token}`,
          'Content-Type': 'application/json',
          Accept: PROVIDER_ACCOUNT_SUBSCRIPTION_ACCEPT,
        },
      },
      { includeAuth: false },
    );

    if (response.status === 404) return null;

    if (!response.ok) {
      if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
        let message = 'Failed to load provider account usage';
        try {
          const json = await response.json();
          message = extractErrorCode(json) ?? message;
        } catch {
          // ignore
        }
        throw new HappyError(message, false, { status: response.status, kind: 'server' });
      }
      throw new Error(`Failed to load provider account usage: ${response.status}`);
    }

    const json: unknown = await response.json();
    const parsed = ProviderAccountUsageV3ResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new Error('Invalid provider account usage response');
    }

    if (parsed.data.content.t !== 'plain') return null;

    const baseSnapshot = ProviderAccountUsageSnapshotV1Schema.safeParse(parsed.data.content.v);
    const snapshot = baseSnapshot.success && (parsed.data.subscription !== undefined || parsed.data.recoveryCreditDetails !== undefined)
      ? ProviderAccountUsageSnapshotV1Schema.safeParse({
        ...baseSnapshot.data,
        ...(parsed.data.subscription !== undefined ? { subscription: parsed.data.subscription } : {}),
        ...(parsed.data.recoveryCreditDetails !== undefined ? { recoveryCreditDetails: parsed.data.recoveryCreditDetails } : {}),
      })
      : baseSnapshot;
    if (!snapshot.success || snapshot.data.recordId !== recordId) {
      throw new Error('Invalid provider account usage response');
    }
    return { snapshot: snapshot.data, metadata: parsed.data.metadata };
  });
}

export async function requestProviderAccountUsageRefreshPlain(
  credentials: AuthCredentials,
  params: Readonly<{ recordId: ProviderAccountUsageRecordId | string }>,
  opts?: Readonly<{ signal?: AbortSignal }>,
): Promise<boolean> {
  const recordId = ProviderAccountUsageRecordIdSchema.parse(params.recordId);
  return await backoff(async () => {
    const response = await connectedServiceFetch(
      'requestProviderAccountUsageRefreshPlain',
      `/v3/connect/provider-account-usage/${encodeURIComponent(recordId)}/refresh`,
      {
        method: 'POST',
        signal: opts?.signal,
        headers: {
          Authorization: `Bearer ${credentials.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      },
      { includeAuth: false },
    );

    if (response.status === 404) return false;
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
        let message = 'Failed to request provider account usage refresh';
        try {
          const json = await response.json();
          message = extractErrorCode(json) ?? message;
        } catch {
          // ignore
        }
        throw new HappyError(message, false, { status: response.status, kind: 'server' });
      }
      throw new Error(`Failed to request provider account usage refresh: ${response.status}`);
    }
    return true;
  });
}
