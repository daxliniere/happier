import {
  readNewestSessionModelsMetadataStateV1,
  readSessionAppliedModelMetadataStateV1,
} from '@happier-dev/agents';
import { buildSessionModelChangeEvent, type SessionModelChangeEvent } from '@happier-dev/protocol';

import { readNonBlankSessionControlIdentifier } from '@/agent/runtime/sessionControlIdentifiers';
import type { Metadata } from '@/api/types';

export type SessionModelChangeNotifier = Readonly<{
  /** Records the model the provider is using; announces it when it differs from the last one. */
  observe: (modelId: unknown, catalog?: unknown) => void;
  /**
   * Starts announcing. Earlier observations (provider default, startup override) only set the
   * baseline, unless the caller names the model this session last used: then a different model
   * was picked while the session was stopped, and that is announced too.
   */
  arm: (lastUsedModelId?: unknown) => void;
  /** A caller that announces this switch itself: the next observation of this model only sets the baseline. Null clears it. */
  expectSilentSwitch: (modelId: string | null) => void;
  /** Forgets the baseline for a new provider session. */
  reset: () => void;
}>;

function findModelName(catalog: unknown, modelId: string): string | null {
  if (!Array.isArray(catalog)) return null;
  for (const entry of catalog) {
    if (!entry || typeof entry !== 'object') continue;
    const { id, name } = entry as { id?: unknown; name?: unknown };
    if (id === modelId && typeof name === 'string' && name.trim()) return name.trim();
  }
  return null;
}

/** The model this Agent's last accepted turn ran on, which may predate this process. */
export function readLastAppliedModelId(metadata: Metadata | null | undefined, provider: string): string | null {
  const applied = readSessionAppliedModelMetadataStateV1(metadata);
  return applied?.provider === provider ? applied.modelId : null;
}

/** The model catalog this Agent last published for the session, used to name models. */
export function readPublishedModelCatalog(metadata: Metadata | null | undefined, provider: string): unknown {
  const published = readNewestSessionModelsMetadataStateV1(metadata);
  return published?.provider === provider ? published.availableModels : null;
}

export function createSessionModelChangeNotifier(params: Readonly<{
  sendSessionEvent: (event: SessionModelChangeEvent) => void;
  readPublishedCatalog: () => unknown;
}>): SessionModelChangeNotifier {
  let observed: Readonly<{ modelId: string; label: string | null }> | null = null;
  let armed = false;
  let silentModelId: string | null = null;

  const resolveLabel = (modelId: string, catalog?: unknown): string | null =>
    findModelName(catalog, modelId) ?? findModelName(params.readPublishedCatalog(), modelId);

  const announce = (from: NonNullable<typeof observed>, to: NonNullable<typeof observed>): void => {
    params.sendSessionEvent(buildSessionModelChangeEvent({
      fromModelId: from.modelId,
      fromLabel: resolveLabel(from.modelId) ?? from.label ?? from.modelId,
      toModelId: to.modelId,
      toLabel: to.label ?? to.modelId,
    }));
  };

  return {
    observe(rawModelId, catalog) {
      const modelId = readNonBlankSessionControlIdentifier(rawModelId);
      if (!modelId) return;
      const previous = observed;
      observed = { modelId, label: resolveLabel(modelId, catalog) ?? (previous?.modelId === modelId ? previous.label : null) };
      if (silentModelId === modelId) {
        silentModelId = null;
        return;
      }
      if (armed && previous && previous.modelId !== modelId) announce(previous, observed);
    },
    arm(rawLastUsedModelId) {
      if (armed) return;
      armed = true;
      const lastUsedModelId = readNonBlankSessionControlIdentifier(rawLastUsedModelId);
      if (!lastUsedModelId) return;
      const lastUsed = { modelId: lastUsedModelId, label: resolveLabel(lastUsedModelId) };
      if (!observed) observed = lastUsed;
      else if (observed.modelId !== lastUsedModelId) announce(lastUsed, observed);
    },
    expectSilentSwitch(modelId) {
      silentModelId = readNonBlankSessionControlIdentifier(modelId);
    },
    reset() {
      observed = null;
      armed = false;
      silentModelId = null;
    },
  };
}
