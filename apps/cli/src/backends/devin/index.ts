import { createCatalogDefinedAcpEntry } from '@/agent/acp/catalog/createCatalogDefinedAcpEntry';

import { createDevinBackend } from './acp/backend';
import { createDevinQuotaFetcher } from './connectedServices/quotaFetcher';

const genericEntry = createCatalogDefinedAcpEntry('devin');

export const agent = {
  ...genericEntry,
  connectedServiceQuotaFetcherDescriptor: {
    loadQuota: createDevinQuotaFetcher,
  },
  getAcpBackendFactory: async () => {
    return (opts: unknown) => ({ backend: createDevinBackend(opts as Parameters<typeof createDevinBackend>[0]) });
  },
  getAcpRuntimeFreshSessionInstructionsResolver: async () => {
    const { resolveDevinAgentsMdInstructions } = await import('./rules/resolveDevinAgentsMdInstructions');
    return ({ directory, processEnv }: Readonly<{ directory: string; processEnv: NodeJS.ProcessEnv }>) => (
      resolveDevinAgentsMdInstructions({ cwd: directory, processEnv })
    );
  },
  getAcpRuntimeSessionModelAdapter: async () => {
    const {
      buildDevinSessionModelsFromConfigOptions,
      resolveDevinSessionConfigOptionUpdate,
      resolveDevinSessionModelConfigUpdate,
    } = await import('./acp/modelControls');
    return {
      deriveSessionModelsFromConfigOptions: buildDevinSessionModelsFromConfigOptions,
      resolveSessionModelConfigUpdate: resolveDevinSessionModelConfigUpdate,
      resolveSessionConfigOptionUpdate: resolveDevinSessionConfigOptionUpdate,
    };
  },
};
