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
    // Preserve the probe outcome for the daemon scheduler instead of latching an offline startup as disabled.
    throw Object.assign(new Error(`Quota feature discovery failed: ${snapshot.reason}`), {
      status: snapshot.httpStatus,
      retryable: snapshot.reason === 'network' || snapshot.reason === 'timeout',
    });
  }
  return resolved.decision.state === 'enabled';
}
