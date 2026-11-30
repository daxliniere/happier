import type { ConnectedServiceBindingsV1, ConnectedServiceId } from '@happier-dev/protocol';

import { readConnectedServiceProfileHealths } from '@/cloud/connectedServices/resolveConnectedServiceCredentials';

/**
 * Replaces any single-profile binding whose profile no longer exists with native auth, and reports
 * what it replaced. Pool bindings and bindings that exist are untouched, and an unreadable profile
 * list changes nothing. Used so a default is never written onto a session when it can only fail.
 */
export async function dropConnectedBindingsToMissingProfiles(params: Readonly<{
  api: Parameters<typeof readConnectedServiceProfileHealths>[0]['api'];
  bindings: ConnectedServiceBindingsV1;
}>): Promise<Readonly<{
  bindings: ConnectedServiceBindingsV1;
  dropped: ReadonlyArray<Readonly<{ serviceId: string; profileId: string }>>;
}>> {
  const next: Record<string, ConnectedServiceBindingsV1['bindingsByServiceId'][string]> = {};
  const dropped: Array<{ serviceId: string; profileId: string }> = [];
  for (const [serviceId, binding] of Object.entries(params.bindings.bindingsByServiceId)) {
    if (binding.source === 'connected' && binding.selection === 'profile') {
      const health = await readConnectedServiceProfileHealths({
        api: params.api,
        serviceId: serviceId as ConnectedServiceId,
        profileIds: [binding.profileId],
      });
      if (health.get(binding.profileId)?.kind === 'confirmed_missing') {
        dropped.push({ serviceId, profileId: binding.profileId });
        next[serviceId] = { source: 'native' };
        continue;
      }
    }
    next[serviceId] = binding;
  }
  return dropped.length === 0
    ? { bindings: params.bindings, dropped }
    : { bindings: { ...params.bindings, bindingsByServiceId: next }, dropped };
}
