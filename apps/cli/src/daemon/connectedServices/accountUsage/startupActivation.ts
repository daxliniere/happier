import type {
  ConnectedServiceId,
  ConnectedServiceUsageSourceV1,
} from '@happier-dev/protocol';

import type { DaemonServerWorkRequest, DaemonServerWorkScheduler } from '../../serverWork/types';

/**
 * Starts the daemon's quota worker. Whether quotas are enabled is resolved inside the retried
 * activation: a relay that is unreachable at daemon startup is retried until it answers, so
 * on-demand usage refreshes resume once it is back. A relay that explicitly disables quotas
 * (`resolvePolicy` returns null) leaves the worker off without retrying.
 */
export async function activateConnectedServiceQuotaAutomationAfterProviderAccountUsageHydration<
  TPolicy extends Readonly<{ serviceIds: readonly ConnectedServiceId[] }>,
  TCoordinator extends Readonly<{
    scheduleCurrentSourceRefresh: (sources: readonly ConnectedServiceUsageSourceV1[]) => unknown;
  }>,
  TLoopHandle,
>(input: Readonly<{
  resolvePolicy: () => Promise<TPolicy | null>;
  serverWorkScheduler: DaemonServerWorkScheduler;
  retry: NonNullable<DaemonServerWorkRequest<null>['retry']>;
  awaitReadiness: () => Promise<void>;
  hydrate: (input: Readonly<{
    serviceIds: readonly ConnectedServiceId[];
  }>) => Promise<Readonly<{
    refreshSources: ConnectedServiceUsageSourceV1[];
  }>>;
  createCoordinator: (policy: TPolicy) => TCoordinator;
  startLoop: (coordinator: TCoordinator) => TLoopHandle;
  onActivationError: (error: unknown) => void;
}>): Promise<
  | Readonly<{ status: 'disabled' }>
  | Readonly<{ status: 'quota_policy_disabled'; error: unknown }>
  | Readonly<{ status: 'active'; coordinator: TCoordinator; loopHandle: TLoopHandle }>
> {
  let disabled = false;
  let activation: Readonly<{ status: 'active'; coordinator: TCoordinator; loopHandle: TLoopHandle }> | undefined;
  let activationError: unknown;
  const outcome = await input.serverWorkScheduler.enqueue({
    key: 'connectedServiceQuotaActivation',
    purpose: 'connectedServiceQuotaActivation',
    kind: 'livenessReadiness',
    payload: null,
    payloadBytes: 0,
    retry: input.retry,
    run: async () => {
      try {
        const policy = await input.resolvePolicy();
        if (input.retry.signal.aborted) return;
        if (!policy) {
          disabled = true;
          return;
        }
        await input.awaitReadiness();
        if (input.retry.signal.aborted) return;
        const hydration = await input.hydrate({ serviceIds: [...new Set(policy.serviceIds)] });
        if (input.retry.signal.aborted) return;
        const coordinator = input.createCoordinator(policy);
        coordinator.scheduleCurrentSourceRefresh(hydration.refreshSources);
        const loopHandle = input.startLoop(coordinator);
        activation = { status: 'active', coordinator, loopHandle };
      } catch (error) {
        activationError = error;
        throw error;
      }
    },
  });
  if (disabled || input.retry.signal.aborted || outcome.status === 'suppressed') return { status: 'disabled' };
  if (activation) return activation;
  input.onActivationError(activationError);
  return { status: 'quota_policy_disabled', error: activationError };
}
