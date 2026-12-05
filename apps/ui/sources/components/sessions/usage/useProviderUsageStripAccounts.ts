import { useEnabledAgentIds } from '@/agents/hooks/useEnabledAgentIds';
import { useProfile, useSetting } from '@/sync/domains/state/storage';

import { resolveProviderUsageGaugeWindowMode } from './resolveProviderUsageGaugeWindowMode';
import { useProviderUsageGauges } from './useProviderUsageGauges';

/** Every account the header HUD can show, in natural order, before the owner's arrangement. */
export function useProviderUsageStripAccounts(fetchEnabled: boolean) {
    const agentIds = useEnabledAgentIds();
    const accountProfile = useProfile();
    const windowMode = resolveProviderUsageGaugeWindowMode(useSetting('sessionProviderUsageGaugeWindowMode'));
    const { accounts, gauges, configuredAgentIds, refreshAgent } = useProviderUsageGauges({
        agentIds,
        accountProfileConnectedServicesV2: accountProfile?.connectedServicesV2 ?? [],
        windowMode,
        fetchEnabled,
    });
    // Only providers with an account of their own appear; each of their accounts is listed separately.
    const entries = accounts.filter((account) => gauges.has(account.agentId) || configuredAgentIds.has(account.agentId));
    return { entries, refreshAgent };
}
