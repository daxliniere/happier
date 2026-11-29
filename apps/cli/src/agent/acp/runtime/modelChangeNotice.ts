import { readNonBlankSessionControlIdentifier } from '@/agent/runtime/sessionControlIdentifiers';

export type AcpModelChangeNotifier = Readonly<{
  /** Records the provider-reported current model; announces it when it differs from the last one. */
  observe: (modelId: unknown, catalog?: unknown) => void;
  /** Starts announcing. Earlier observations (provider default, startup override) only set the baseline. */
  arm: () => void;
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

export function createAcpModelChangeNotifier(params: Readonly<{
  announce: (message: string) => void;
  readPublishedCatalog: () => unknown;
}>): AcpModelChangeNotifier {
  let observedModelId: string | null = null;
  let armed = false;
  let silentModelId: string | null = null;

  return {
    observe(modelId, catalog) {
      const nextModelId = readNonBlankSessionControlIdentifier(modelId);
      if (!nextModelId) return;
      const previousModelId = observedModelId;
      observedModelId = nextModelId;
      if (silentModelId === nextModelId) {
        silentModelId = null;
        return;
      }
      if (!armed || !previousModelId || previousModelId === nextModelId) return;
      const label = findModelName(catalog, nextModelId)
        ?? findModelName(params.readPublishedCatalog(), nextModelId)
        ?? nextModelId;
      params.announce(`Model changed to ${label}`);
    },
    arm() {
      armed = true;
    },
    expectSilentSwitch(modelId) {
      silentModelId = readNonBlankSessionControlIdentifier(modelId);
    },
    reset() {
      observedModelId = null;
      armed = false;
      silentModelId = null;
    },
  };
}
