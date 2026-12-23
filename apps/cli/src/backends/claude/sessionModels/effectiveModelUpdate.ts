import type { reconcileClaudeSessionModelsState } from './reconcileClaudeSessionModelsState';
import { providers } from '@happier-dev/agents';
import type { SessionModelChangeEvent } from '@happier-dev/protocol';
import type { Metadata } from '@/api/types';
import {
  createSessionModelChangeNotifier,
  readLastAppliedModelId,
  type SessionModelChangeNotifier,
} from '@/agent/runtime/session/models/modelChangeNotice';
import { updateMetadataBestEffort } from '@/api/session/sessionWritesBestEffort';

import { buildClaudeSessionModelsMetadataWithCurrentModelId } from '../remote/buildClaudeSessionModelsMetadataFromSupportedModels';

export type ClaudeEffectiveModelUpdateSource = 'statusline' | 'transcript' | 'sdk' | 'control';
export type ClaudeEffectiveModelObservation = Readonly<{ modelId: string; reasoningEffort?: string }>;

type ClaudeEffectiveModelUpdateClient = Readonly<{
  sendSessionEvent(event: SessionModelChangeEvent, id?: string): void;
  updateMetadata(updater: (metadata: Metadata) => Metadata): void | Promise<void>;
  getMetadataSnapshot?: () => Metadata | null;
}>;

type EffectiveModelState = {
  lastSeenModelId: string | null;
  lastMetadataRequestKey: string | null;
  changeNotifier: SessionModelChangeNotifier;
  /** The model the notifier last saw, without any `[1m]` variant suffix. */
  noticedModelId: string | null;
  /** The model a live source has already reported leaving. */
  supersededModelId: string | null;
};

const stateByClient = new WeakMap<object, EffectiveModelState>();

function stateFor(client: ClaudeEffectiveModelUpdateClient): EffectiveModelState {
  const existing = stateByClient.get(client);
  if (existing) return existing;
  const changeNotifier = createSessionModelChangeNotifier({
    sendSessionEvent: (event) => client.sendSessionEvent(event),
    readPublishedCatalog: () => readClaudeSessionModelsState(readMetadataSnapshot(client))?.availableModels
      ?.map(({ id, name }) => toNoticeModel(id, name)),
  });
  // The applied record is written from observed runtime evidence only, so it still names the model
  // this session last ran on. `sessionModelsV1` can already name a newly picked model here.
  const lastAppliedModelId = readLastAppliedModelId(readMetadataSnapshot(client), 'claude');
  changeNotifier.arm(lastAppliedModelId ? providers.claude.stripClaude1mSuffix(lastAppliedModelId) : null);
  const created: EffectiveModelState = {
    lastSeenModelId: null,
    lastMetadataRequestKey: null,
    changeNotifier,
    noticedModelId: null,
    supersededModelId: null,
  };
  stateByClient.set(client, created);
  return created;
}

/** Transcript rows carry the bare id of a `[1m]` variant, so notices compare models without the suffix. */
function toNoticeModel(modelId: string, name: string | null): { id: string; name: string } {
  const id = providers.claude.stripClaude1mSuffix(modelId);
  return { id, name: providers.claude.normalizeClaudeModelDisplayName(name, id) };
}

function noticeModelChange(
  state: EffectiveModelState,
  params: Readonly<{ modelId: string; displayName: string | null; source: ClaudeEffectiveModelUpdateSource }>,
): void {
  const model = toNoticeModel(params.modelId, params.displayName);
  if (params.source === 'transcript') {
    // A request already in flight during a switch writes its row after the live source moved on.
    if (model.id === state.supersededModelId) return;
  } else if (state.noticedModelId !== model.id) {
    state.supersededModelId = state.noticedModelId;
  }
  state.noticedModelId = model.id;
  state.changeNotifier.observe(model.id, params.displayName ? [model] : null);
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function readPositiveTokens(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : null;
}

type SessionModelsState = NonNullable<Metadata['sessionModelsV1']>;
type SessionModelEntry = NonNullable<SessionModelsState['availableModels']>[number];

function readClaudeSessionModelsState(metadata: Metadata | null | undefined): SessionModelsState | null {
  const primary = metadata?.sessionModelsV1;
  if (primary?.provider === 'claude') return primary;
  const legacy = metadata?.acpSessionModelsV1;
  if (legacy?.provider === 'claude') return legacy;
  return null;
}

function readActiveClaudeModelId(metadata: Metadata | null | undefined): string | null {
  return readString(readClaudeSessionModelsState(metadata)?.currentModelId);
}

function findSessionModelEntry(
  metadata: Metadata | null | undefined,
  modelId: string,
): SessionModelEntry | null {
  const state = readClaudeSessionModelsState(metadata);
  const entries = Array.isArray(state?.availableModels) ? state.availableModels : [];
  return entries.find((entry) => entry.id === modelId) ?? null;
}

function hasRequestedModelDetails(params: Readonly<{
  metadata: Metadata | null | undefined;
  modelId: string;
  displayName: string | null;
  contextWindowTokens: number | null;
  reasoningEffort: string | null;
}>): boolean {
  if (params.displayName === null && params.contextWindowTokens === null && params.reasoningEffort === null) return true;
  const entry = findSessionModelEntry(params.metadata, params.modelId);
  if (!entry) return false;
  if (params.displayName !== null && entry.name !== params.displayName) return false;
  if (params.contextWindowTokens !== null && entry.contextWindowTokens !== params.contextWindowTokens) return false;
  const effortOption = entry.modelOptions?.find(option => option.id === 'reasoning_effort');
  if (params.reasoningEffort !== null && effortOption && effortOption.currentValue !== params.reasoningEffort) return false;
  return true;
}

function readMetadataSnapshot(client: ClaudeEffectiveModelUpdateClient): Metadata | null {
  try {
    return client.getMetadataSnapshot?.() ?? null;
  } catch {
    return null;
  }
}

function buildMetadataRequestKey(params: Readonly<{
  modelId: string;
  displayName: string | null;
  contextWindowTokens: number | null;
  reasoningEffort: string | null;
}>): string {
  return `${params.modelId}|${params.displayName ?? ''}|${params.contextWindowTokens ?? ''}|${params.reasoningEffort ?? ''}`;
}

export function applyClaudeEffectiveModelUpdate(params: Readonly<{
  client: ClaudeEffectiveModelUpdateClient;
  reconcileModels?: typeof reconcileClaudeSessionModelsState;
  modelId?: string | null;
  displayName?: string | null;
  contextWindowTokens?: number | null;
  reasoningEffort?: string | null;
  source: ClaudeEffectiveModelUpdateSource;
  logPrefix: string;
}>): void {
  const state = stateFor(params.client);
  // Effort-only control evidence can refine the last observed model, never a catalog/selection seed.
  const modelId = readString(params.modelId) ?? state.lastSeenModelId;
  if (!modelId) return;

  const displayName = readString(params.displayName);
  const contextWindowTokens = readPositiveTokens(params.contextWindowTokens);
  const reasoningEffort = readString(params.reasoningEffort);
  const metadataSnapshot = readMetadataSnapshot(params.client);
  const previousModelId = readActiveClaudeModelId(metadataSnapshot) ?? state.lastSeenModelId;
  noticeModelChange(state, { modelId, displayName, source: params.source });
  const metadataRequestKey = buildMetadataRequestKey({ modelId, displayName, contextWindowTokens, reasoningEffort });

  const alreadyAppliedInMemory = state.lastSeenModelId === modelId;
  const appliedModel = metadataSnapshot?.sessionAppliedModelV1;
  const shouldUpdateMetadata =
    appliedModel?.provider !== 'claude' || appliedModel.modelId !== modelId
    || (!alreadyAppliedInMemory && previousModelId !== modelId)
    || !hasRequestedModelDetails({ metadata: metadataSnapshot, modelId, displayName, contextWindowTokens, reasoningEffort });
  // Even when metadata already matches, record the live observation in the session's source
  // contributions so a later catalog/SDK publication cannot replace it with a catalog estimate.
  if (!shouldUpdateMetadata && params.reconcileModels) {
    buildClaudeSessionModelsMetadataWithCurrentModelId({
      currentModelId: modelId,
      metadata: metadataSnapshot,
      reconcileModels: params.reconcileModels,
      currentModel: {
        ...(displayName ? { name: displayName } : {}),
        ...(contextWindowTokens !== null ? { contextWindowTokens } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
      },
    });
  }
  if (shouldUpdateMetadata && state.lastMetadataRequestKey !== metadataRequestKey) {
    state.lastMetadataRequestKey = metadataRequestKey;
    updateMetadataBestEffort(
      params.client,
      (metadata) => ({
        ...metadata,
        // Observed Claude runtime evidence owns Running; prompt acceptance proves input custody only.
        sessionAppliedModelV1: metadata.sessionAppliedModelV1?.provider === 'claude'
          && metadata.sessionAppliedModelV1.modelId === modelId
          ? metadata.sessionAppliedModelV1
          : { v: 1, provider: 'claude', modelId, updatedAt: Date.now() },
        ...(buildClaudeSessionModelsMetadataWithCurrentModelId({
          currentModelId: modelId,
          reconcileModels: params.reconcileModels,
          metadata,
          currentModel: {
            ...(displayName ? { name: displayName } : {}),
            ...(contextWindowTokens !== null ? { contextWindowTokens } : {}),
            ...(reasoningEffort ? { reasoningEffort } : {}),
          },
        }) ?? {}),
      }),
      params.logPrefix,
      'runtime_model_update',
    );
  }

  state.lastSeenModelId = modelId;
}
