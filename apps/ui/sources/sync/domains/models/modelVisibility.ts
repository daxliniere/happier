import { z } from 'zod';
import { BackendTargetKeySchema } from '@happier-dev/protocol';

import type { AgentId } from '@/agents/catalog/catalog';
import { opaqueSessionControlIdentifierSchema } from '@/sync/domains/sessionControl/opaqueIdentifiers';
import { matchesSessionControlProvider, readSessionModelsState } from '@/sync/domains/sessionControl/readSessionControlMetadata';
import type { Metadata } from '@/sync/domains/state/storageTypes';
import { EMPTY_MODEL_ORDER, sortItemsByModelOrder } from './modelOrdering';

export const HiddenModelSelectionV1Schema = z.object({
    backendTargetKey: BackendTargetKeySchema,
    modelId: opaqueSessionControlIdentifierSchema.refine((id) => id !== 'default'),
    modelLabel: z.string().optional(),
    backendLabel: z.string().optional(),
});

export type HiddenModelSelectionV1 = z.infer<typeof HiddenModelSelectionV1Schema>;

const NO_HIDDEN_MODELS: ReadonlySet<string> = new Set();

export function getHiddenModelIds(
    selections: readonly HiddenModelSelectionV1[] | undefined,
    backendTargetKey: string | null | undefined,
): ReadonlySet<string> {
    if (!backendTargetKey || !selections?.length) return NO_HIDDEN_MODELS;
    const ids = new Set<string>();
    for (const entry of selections) {
        if (entry.backendTargetKey === backendTargetKey && entry.modelId !== 'default') ids.add(entry.modelId);
    }
    return ids.size > 0 ? ids : NO_HIDDEN_MODELS;
}

export function filterVisibleModelOptions<Option extends Readonly<{ value: string }>>(
    options: readonly Option[],
    hiddenIds: ReadonlySet<string>,
    order: readonly string[] = EMPTY_MODEL_ORDER,
): readonly Option[] {
    const visibleOptions = hiddenIds.size === 0 ? options : options.filter((option) => !hiddenIds.has(option.value));
    return sortItemsByModelOrder(visibleOptions, order, (option) => [option.value]);
}

export function setModelHidden(
    selections: readonly HiddenModelSelectionV1[],
    entry: HiddenModelSelectionV1,
    hidden: boolean,
): HiddenModelSelectionV1[] {
    const otherSelections = selections.filter((selection) => (
        selection.backendTargetKey !== entry.backendTargetKey || selection.modelId !== entry.modelId
    ));
    return hidden ? [...otherSelections, entry] : otherSelections;
}

export function buildModelVisibilityRows(
    availableModels: readonly Readonly<{ value: string; label: string }>[],
    hiddenModels: readonly HiddenModelSelectionV1[],
): readonly Readonly<{ modelId: string; modelLabel: string; hidden: boolean }>[] {
    const models = new Map<string, string>();
    const hiddenIds = new Set(hiddenModels.map((model) => model.modelId));
    for (const model of availableModels) {
        if (model.value !== 'default' && model.value.trim() && !models.has(model.value)) {
            models.set(model.value, model.label || model.value);
        }
    }
    for (const model of hiddenModels) {
        if (!models.has(model.modelId)) models.set(model.modelId, model.modelLabel || model.modelId);
    }
    return Array.from(models, ([modelId, modelLabel]) => ({ modelId, modelLabel, hidden: hiddenIds.has(modelId) }));
}

/**
 * Models that a running session of this provider has observed, in the same shape the composer
 * reads. The probe alone can lag behind the runtime (a static catalog may not list a model the
 * runtime already offers), so the manager lists these too.
 */
export function collectObservedModelOptionsForProvider(
    sessions: readonly Readonly<{ metadata: Metadata | null | undefined }>[],
    agentId: AgentId,
): readonly Readonly<{ value: string; label: string }>[] {
    const observed = new Map<string, string>();
    for (const session of sessions) {
        const state = readSessionModelsState(session.metadata);
        if (!state || !matchesSessionControlProvider({ agentId, metadata: session.metadata, provider: state.provider })) continue;
        for (const model of state.availableModels) {
            if (!observed.has(model.id)) observed.set(model.id, model.name);
        }
    }
    return Array.from(observed, ([value, label]) => ({ value, label }));
}

type ModelFamilyVersion = Readonly<{ id: string; family: string; version: readonly number[] }>;
type ModelIdToken = Readonly<{
    raw: string;
    residue: string;
    version: readonly number[] | null;
    pureNumeric: boolean;
    dateSnapshot: boolean;
}>;

const NON_VERSION_NUMERIC_SUFFIXES = new Set(['b', 'kb', 'mb', 'gb', 'tb', 'k', 'm', 'x']);

function readModelIdToken(raw: string): ModelIdToken {
    if (/^\d{8}$/.test(raw)) {
        return { raw, residue: '', version: null, pureNumeric: false, dateSnapshot: true };
    }
    if (/^\d+$/.test(raw)) {
        return { raw, residue: '', version: [Number(raw)], pureNumeric: true, dateSnapshot: false };
    }

    const digitRuns = raw.match(/\d+/g);
    if (!digitRuns || digitRuns.length !== 1) {
        return { raw, residue: raw, version: null, pureNumeric: false, dateSnapshot: false };
    }
    const digits = digitRuns[0];
    const digitIndex = raw.indexOf(digits);
    const suffix = raw.slice(digitIndex + digits.length);
    // A long suffix makes the whole token part of the model-line name (`7instruct`), while a
    // size/unit suffix (`70b`, `8k`) is a variant rather than a release version. One remaining
    // letter can be a model-line suffix (`4o`) and stays in the family residue.
    if (suffix.length > 1 || NON_VERSION_NUMERIC_SUFFIXES.has(suffix)) {
        return { raw, residue: raw, version: null, pureNumeric: false, dateSnapshot: false };
    }
    const prefix = raw.slice(0, digitIndex);
    return {
        raw,
        residue: `${prefix}${suffix}`,
        version: [Number(digits)],
        pureNumeric: false,
        dateSnapshot: false,
    };
}

/**
 * Split a model id into its family and primary version. Versions are often hyphenated
 * (`claude-opus-5-5`), may be major-only beside a major.minor sibling (`gpt-6` beside
 * `gpt-6-2`), and occasionally sit in a different position (`claude-5-fable`) or inside a
 * model-line token (`kimi-k3-1`). Removing the primary numeric run — rather than preserving
 * its position or length — keeps those spellings in one family. Other numeric tokens stay in
 * the family so parameter/context sizes such as `8b` and `70b` remain separate variants.
 * Date snapshots (`-20251101`) are not versions, so a pinned snapshot shares its alias's
 * family. Bracketed variants such as `[1m]` are not separate releases and are never ranked.
 */
function readModelFamilyVersion(id: string): ModelFamilyVersion | null {
    if (id.includes('[')) return null;
    const tokens = id.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(readModelIdToken);
    const versionStart = tokens.findIndex((token) => token.version !== null);
    if (versionStart < 0) return null;

    let versionEnd = versionStart + 1;
    while (tokens[versionEnd]?.pureNumeric === true) versionEnd += 1;
    const version = tokens.slice(versionStart, versionEnd).flatMap((token) => token.version ?? []);
    const family = tokens.flatMap((token, index) => {
        if (token.dateSnapshot) return [];
        if (index >= versionStart && index < versionEnd) return token.residue ? [token.residue] : [];
        return [token.raw];
    }).join('-');
    if (!family) return null;
    return { id, family, version };
}

function compareVersions(left: readonly number[], right: readonly number[]): number {
    for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
        const difference = (left[index] ?? 0) - (right[index] ?? 0);
        if (difference !== 0) return difference;
    }
    return 0;
}

/**
 * Ids of every model that has a newer version in its own family, e.g. `gpt-5.6-sol` and
 * `gpt-6.1-sol` when `gpt-6.2-sol` is present. Models without a version are never outdated.
 */
export function selectOutdatedModelIds(models: readonly Readonly<{ value: string }>[]): readonly string[] {
    const parsed = models.flatMap((model) => {
        const entry = readModelFamilyVersion(model.value);
        return entry ? [entry] : [];
    });
    const newestByFamily = new Map<string, readonly number[]>();
    for (const entry of parsed) {
        const current = newestByFamily.get(entry.family);
        if (!current || compareVersions(entry.version, current) > 0) newestByFamily.set(entry.family, entry.version);
    }
    return parsed
        .filter((entry) => compareVersions(entry.version, newestByFamily.get(entry.family) ?? entry.version) < 0)
        .map((entry) => entry.id);
}

export type ModelVisibilityGroup = Readonly<{
    modelLabel: string;
    modelIds: readonly string[];
    /** True only when every id in the group is hidden. */
    hidden: boolean;
}>;

function areRelatedModelIds(left: string, right: string): boolean {
    return left.includes(right) || right.includes(left);
}

/**
 * One row per model rather than per id. A provider can list the same model as a floating alias
 * (`haiku`), a full id (`claude-haiku-5-5`) and a pinned snapshot (`claude-haiku-4-5-20251001`).
 * Ids are grouped only when they share a label and one id contains the other, so two unrelated
 * models that happen to share a display name (`openai/gpt-5` and `azure/gpt-5`) stay separate.
 * The rule uses only what the provider reports, so it covers models that do not exist yet.
 */
export function groupModelVisibilityRows(
    rows: readonly Readonly<{ modelId: string; modelLabel: string; hidden: boolean }>[],
): readonly ModelVisibilityGroup[] {
    const groups: { modelLabel: string; labelKey: string; rows: Readonly<{ modelId: string; hidden: boolean }>[] }[] = [];
    for (const row of rows) {
        const labelKey = row.modelLabel.trim().toLowerCase();
        const group = groups.find((candidate) => candidate.labelKey === labelKey
            && candidate.rows.some((member) => areRelatedModelIds(member.modelId, row.modelId)));
        if (group) group.rows.push(row);
        else groups.push({ modelLabel: row.modelLabel, labelKey, rows: [row] });
    }
    return groups.map((group) => ({
        modelLabel: group.modelLabel,
        modelIds: group.rows.map((member) => member.modelId),
        hidden: group.rows.every((member) => member.hidden),
    }));
}
