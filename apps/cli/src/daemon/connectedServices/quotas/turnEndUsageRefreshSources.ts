import type { ConnectedServiceUsageSourceV1 } from '@happier-dev/protocol';

import type { ConnectedServiceRuntimeBindingIdentity } from '../runtimeRegistry/target';

type TurnLifecycleEvent = 'prompt_or_steer' | 'task_started' | 'assistant_message_end' | 'turn_cancelled';

type TurnEndBinding = Pick<ConnectedServiceRuntimeBindingIdentity, 'serviceId' | 'profileId' | 'groupId' | 'generation'>;

/** Shortest gap between two turn-end re-checks of one account, so a run of short turns cannot provoke rate limits. */
export const TURN_END_USAGE_REFRESH_MIN_INTERVAL_MS = 5 * 60_000;

/**
 * Picks the accounts to re-check when a Session's turn ends. A turn is the only Happier activity that
 * consumes usage, so its end is when the account's figures can have changed; the quota loop treats
 * these sources as a forced refresh, ahead of the provider's routine poll interval. Each account is
 * re-checked at most once per `minIntervalMs`, across all Sessions, unless its provider asks for a
 * longer gap through `minIntervalMsForService`; a provider's own failure backoff still applies on top.
 */
export function createTurnEndUsageRefreshSources(options: Readonly<{
  minIntervalMs?: number;
  minIntervalMsForService?: (serviceId: TurnEndBinding['serviceId']) => number | undefined;
  now?: () => number;
}> = {}): (input: Readonly<{ event: TurnLifecycleEvent; bindings: ReadonlyArray<TurnEndBinding> }>) => ConnectedServiceUsageSourceV1[] {
  const minIntervalMs = options.minIntervalMs ?? TURN_END_USAGE_REFRESH_MIN_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const nextRefreshAtByAccount = new Map<string, number>();

  return (input) => {
    if (input.event !== 'assistant_message_end' && input.event !== 'turn_cancelled') return [];
    const nowMs = now();
    for (const [account, nextRefreshAtMs] of nextRefreshAtByAccount) {
      if (nowMs >= nextRefreshAtMs) nextRefreshAtByAccount.delete(account);
    }
    const sources: ConnectedServiceUsageSourceV1[] = [];
    for (const binding of input.bindings) {
      const account = `${binding.serviceId}\u0000${binding.profileId}`;
      if (nextRefreshAtByAccount.has(account)) continue;
      nextRefreshAtByAccount.set(account, nowMs + (options.minIntervalMsForService?.(binding.serviceId) ?? minIntervalMs));
      // The quota loop drops a pool source without a generation, so re-check that member as its own account.
      sources.push(binding.groupId && binding.generation != null
        ? {
          serviceId: binding.serviceId,
          profileId: binding.profileId,
          bindingKind: 'group_member',
          groupId: binding.groupId,
          groupGeneration: binding.generation,
        }
        : { serviceId: binding.serviceId, profileId: binding.profileId, bindingKind: 'profile' });
    }
    return sources;
  };
}
