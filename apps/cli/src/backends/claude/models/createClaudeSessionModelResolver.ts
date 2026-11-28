import { providers } from '@happier-dev/agents';
import { parseBooleanEnv } from '@happier-dev/protocol';

import {
  notifyUnavailableSessionModel,
  resolveUnavailableSessionModel,
} from '@/agent/runtime/session/models/resolveUnavailableSessionModel';
import { logModelProbeFailure } from '@/capabilities/probes/modelProbeDiagnostics';

import { parseClaudeSdkFlagOverridesFromArgs } from '../remote/sdkFlagOverrides';
import { resolveClaudeModelCatalogResolution, type ResolveClaudeModelCatalogParams } from './resolveClaudeModelCatalog';
import { DEFAULT_ANTHROPIC_BASE_URL } from './fetchAnthropicModels';

export function createClaudeSessionModelResolver(params: Pick<
  ResolveClaudeModelCatalogParams,
  'cwd' | 'accountSettings' | 'processEnv'
> & Readonly<{
  claudeArgs?: string[];
  resolveTimeoutMs: () => number;
}>) {
  const env = params.processEnv ?? process.env;
  const baseUrl = env.ANTHROPIC_BASE_URL?.trim().replace(/\/$/u, '');
  const usesAnthropicCatalog = (!baseUrl || baseUrl === DEFAULT_ANTHROPIC_BASE_URL)
    && !parseBooleanEnv(env.CLAUDE_CODE_USE_ANTHROPIC_AWS, false)
    && !parseBooleanEnv(env.CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD, false)
    && !parseBooleanEnv(env.CLAUDE_CODE_USE_BEDROCK, false)
    && !parseBooleanEnv(env.CLAUDE_CODE_USE_VERTEX, false)
    && !parseBooleanEnv(env.CLAUDE_CODE_USE_FOUNDRY, false)
    && !parseBooleanEnv(env.CLAUDE_CODE_USE_MANTLE, false);
  const hasNativeModelFlag = Boolean(parseClaudeSdkFlagOverridesFromArgs(params.claudeArgs).model);
  const announcedModels = new Set<string>();
  let observation: Promise<Awaited<ReturnType<typeof resolveClaudeModelCatalogResolution>> | null> | undefined;

  return async (
    requestedModelId: string | undefined,
    sendSessionEvent: NonNullable<Parameters<typeof notifyUnavailableSessionModel>[0]['sendSessionEvent']>,
  ): Promise<string | undefined> => {
    // Claude Code aliases, implicit defaults, and custom provider identifiers are outside the
    // Anthropic Models API's membership contract.
    const id = requestedModelId?.trim();
    if (hasNativeModelFlag || !usesAnthropicCatalog || !id?.startsWith('claude-')) return requestedModelId;
    const baseId = providers.claude.isClaude1mModelId(id) ? id.slice(0, -4) : id;
    if (baseId.endsWith('-latest')) return requestedModelId;

    observation ??= resolveClaudeModelCatalogResolution({
      cwd: params.cwd,
      timeoutMs: params.resolveTimeoutMs(),
      accountSettings: params.accountSettings,
      processEnv: env,
      requireComplete: true,
    }).catch((error: unknown) => {
      logModelProbeFailure({ scope: 'claude', reason: 'session-model-inventory-failed', error });
      return null;
    });
    const catalog = await observation;
    if (catalog?.source !== 'dynamic' || catalog.refreshError) return requestedModelId;

    if (catalog.models.some((model) => model.id === baseId || model.id.replace(/-\d{8}$/u, '') === baseId)) {
      return requestedModelId;
    }
    const fallback = resolveUnavailableSessionModel({ requestedModelId: id, offeredModels: catalog.models });
    if (!fallback) return requestedModelId;
    if (!announcedModels.has(id)) {
      announcedModels.add(id);
      notifyUnavailableSessionModel({ provider: 'claude', fallback, sendSessionEvent });
    }
    return fallback.modelId;
  };
}
