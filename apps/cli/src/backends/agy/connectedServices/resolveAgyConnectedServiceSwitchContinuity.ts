import type { ConnectedServiceSwitchContinuityParams, ConnectedServiceSwitchContinuityResult } from '@/backends/types';
import { isExactSameConnectedServiceSelection, providerSessionStateUnavailableForResume } from '@/backends/connectedServices/switchContinuityContext';
import { verifyResumeReachableAgy } from './verifyResumeReachableAgy';

export async function resolveAgyConnectedServiceSwitchContinuity(params: ConnectedServiceSwitchContinuityParams): Promise<ConnectedServiceSwitchContinuityResult> {
  if (params.serviceId !== 'antigravity') return { mode: 'unsupported', reason: 'unsupported_service' };
  if (!isExactSameConnectedServiceSelection(params)) {
    // The ACP runtime publishes the resume id as soon as a provider session is bound, so a CLI
    // default session without one has no conversation to carry (for example, every launch failed).
    if (params.previousBinding?.source !== 'connected' && !params.vendorResumeId?.trim()) {
      return { mode: 'restart_same_home', reason: 'agy_no_provider_conversation' };
    }
    return { mode: 'restart_shared_state_required', reason: 'agy_shared_state_required' };
  }
  if (!params.targetMaterializedRoot || !params.targetMaterializedEnv || !params.vendorResumeId || !params.cwd || !params.connectedServiceMaterializationIdentityV1) {
    return providerSessionStateUnavailableForResume();
  }
  const reachable = await verifyResumeReachableAgy({
    targetMaterializedRoot: params.targetMaterializedRoot, targetMaterializedEnv: params.targetMaterializedEnv,
    vendorResumeId: params.vendorResumeId, cwd: params.cwd, targetStrict: true,
  });
  return reachable.ok ? { mode: 'restart_same_home' } : providerSessionStateUnavailableForResume();
}
