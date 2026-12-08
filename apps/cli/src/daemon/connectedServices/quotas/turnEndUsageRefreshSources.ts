import type { ConnectedServiceUsageSourceV1 } from '@happier-dev/protocol';

import type { ConnectedServiceRuntimeBindingIdentity } from '../runtimeRegistry/target';

type TurnLifecycleEvent = 'prompt_or_steer' | 'task_started' | 'assistant_message_end' | 'turn_cancelled';

/**
 * The accounts to re-check when a Session's turn ends. A turn is the only Happier activity that
 * consumes usage, so its end is when the account's figures can have changed; the quota loop treats
 * these sources as a forced refresh, ahead of the provider's routine poll interval.
 */
export function readTurnEndUsageRefreshSources(input: Readonly<{
  event: TurnLifecycleEvent;
  bindings: ReadonlyArray<Pick<ConnectedServiceRuntimeBindingIdentity, 'serviceId' | 'profileId' | 'groupId' | 'generation'>>;
}>): ConnectedServiceUsageSourceV1[] {
  if (input.event !== 'assistant_message_end' && input.event !== 'turn_cancelled') return [];
  return input.bindings.map((binding): ConnectedServiceUsageSourceV1 => (binding.groupId
    ? {
      serviceId: binding.serviceId,
      profileId: binding.profileId,
      bindingKind: 'group_member',
      groupId: binding.groupId,
      ...(binding.generation != null ? { groupGeneration: binding.generation } : {}),
    }
    : { serviceId: binding.serviceId, profileId: binding.profileId, bindingKind: 'profile' }));
}
