import { resolveCliFeatureDecisionForServer } from '@/features/featureDecisionService';

export async function resolveConnectedServicesQuotasDaemonEnabled(params: {
  env: NodeJS.ProcessEnv;
  serverUrl: string;
  timeoutMs?: number;
  featureId?: 'connectedServices.quotas' | 'connectedServices.subscription';
}): Promise<boolean> {
  const resolved = await resolveCliFeatureDecisionForServer({
    featureId: params.featureId ?? 'connectedServices.quotas',
    env: params.env,
    serverUrl: params.serverUrl,
    timeoutMs: params.timeoutMs,
  });

  const snapshot = resolved.serverSnapshot;
  if (resolved.decision.state === 'unknown' && snapshot?.status === 'error') {
    // The relay could not be asked (offline, timed out, 5xx). Throw so the daemon's work scheduler
    // retries, instead of latching an offline startup as "quotas disabled" for the daemon's life.
    throw Object.assign(new Error(`Quota feature discovery failed: ${snapshot.reason}`), {
      status: snapshot.httpStatus,
      retryable: snapshot.reason === 'network' || snapshot.reason === 'timeout',
    });
  }
  return resolved.decision.state === 'enabled';
}
