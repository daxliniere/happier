import * as React from 'react';

import {
    buildAcpConfigOptionOverridesV1FromConfigOptions,
    BackendTargetKeySchema,
    buildBackendTargetKey,
    parseBackendTargetKey,
    type AccountProfile,
    type ConnectedServiceBindingsV1,
    type FeatureDecision,
    type SessionAgentTransitionSelectionV1,
} from '@happier-dev/protocol';

import { getAgentCore, type AgentId } from '@/agents/catalog/catalog';
import type { ResolvedBackendCatalogEntry } from '@/agents/backendCatalog/getResolvedBackendCatalogEntries';
import { resolveNewSessionConnectedServicesBindingsForAgent } from '@/components/sessions/new/modules/connectedServicesNewSessionBindings';
import {
    APPLIED_RUNTIME_MARKER_ICON,
    APPLIED_RUNTIME_MARKER_RAIL_SIZE,
    resolveAppliedRuntimeStatus,
    type AppliedRuntimeStatus,
} from '@/components/sessions/agentInput/appliedRuntimeMarker';
import type { AgentInputChipPickerOption } from '@/components/sessions/agentInput/components/AgentInputChipPickerTypes';
import { announceAccessibilityMessage } from '@/components/ui/accessibility/announceAccessibilityMessage';
import { Icon } from '@/components/ui/icons/Icon';
import { randomUUID } from '@/platform/randomUUID';
import { t } from '@/text';

import { existingSessionDraftSemanticValues } from '@/sync/domains/input/drafts/existingSessionDraftSemanticValues';
import { useExistingSessionDraftSemanticValue } from '@/hooks/session/useExistingSessionDraftSemanticValue';
import type {
    SessionArmedAgentContinuation,
    SessionArmedAgentContinuationSubmission,
} from '@/sync/domains/input/draftValues/sessionDraftValueTypes';
import {
    serverAccountScopeKeySuffix,
    type ServerAccountScope,
} from '@/sync/domains/scope/serverAccountScope';
import type { Settings } from '@/sync/domains/settings/settings';
import { fireAndForget } from '@/utils/system/fireAndForget';

import {
    buildSessionAgentPickerDetailContent,
    type SessionAgentPickerSelection,
} from './buildSessionAgentPickerDetailContent';
import { buildSessionAgentPickerOptions } from './buildSessionAgentPickerOptions';
import { useSessionAgentPickerControls } from './useSessionAgentPickerControls';
import { useSessionContinuationInspections } from './useSessionContinuationInspections';
import {
    resolveSessionAgentContinuationEligibility,
    resolveSessionAgentContinuationSessionReason,
    type SessionAgentContinuationEligibility,
    type SessionAgentContinuationMachineTarget,
    type SessionAgentContinuationSourceState,
} from './resolveSessionAgentContinuationEligibility';

/**
 * The armed intent plus the catalog row it came from, so the picker can keep showing
 * the exact chosen row even when several rows resolve to the same Agent id, and the
 * words the composer's engine chip uses for the chosen model.
 *
 * Declared once, by the Session draft that persists it, so the live value and the
 * stored value can never drift into two shapes of the same choice.
 */
type ArmedAgentContinuation = SessionArmedAgentContinuation;

function readPersistedArmedContinuation(
    scope: ServerAccountScope | null,
    sessionId: string | null,
): ArmedAgentContinuation | undefined {
    return scope && sessionId
        ? existingSessionDraftSemanticValues.read(scope, sessionId, 'routing.agentContinuation')
        : undefined;
}

function writePersistedArmedContinuation(
    scope: ServerAccountScope | null,
    sessionId: string | null,
    next: ArmedAgentContinuation,
): void {
    if (!scope || !sessionId) return;
    existingSessionDraftSemanticValues.write(scope, sessionId, 'routing.agentContinuation', next);
    fireAndForget(
        existingSessionDraftSemanticValues.flush(scope, sessionId),
        { tag: 'useInSessionAgentPickerControls.flushArm' },
    );
}

function clearPersistedArmedContinuation(
    scope: ServerAccountScope | null,
    sessionId: string | null,
): void {
    if (!scope || !sessionId) return;
    existingSessionDraftSemanticValues.clear(scope, sessionId, 'routing.agentContinuation');
    fireAndForget(
        existingSessionDraftSemanticValues.flush(scope, sessionId),
        { tag: 'useInSessionAgentPickerControls.flushClearedArm' },
    );
}

/**
 * The lifetime of one armed choice, as a key. Formed in one place so the value
 * a restore adopts an identity under is the same value the render mints under —
 * two spellings of this would silently re-mint on the very mount the identity
 * has to survive.
 */
function buildArmedContinuationIdentityKey(armScopeKey: string, arm: ArmedAgentContinuation): string {
    return `${armScopeKey} ${arm.backendTargetKey} ${JSON.stringify(arm.intent)}`;
}

function isSameArmedContinuation(
    persisted: ArmedAgentContinuation | undefined,
    expected: ArmedAgentContinuation,
): boolean {
    return persisted?.backendTargetKey === expected.backendTargetKey
        && JSON.stringify(persisted.intent) === JSON.stringify(expected.intent)
        && JSON.stringify(persisted.submission) === JSON.stringify(expected.submission);
}

type UseInSessionAgentPickerControlsParams = Readonly<{
    sessionId: string;
    /**
     * The Server/Account the Session's draft belongs to. The armed Agent is part
     * of that draft, so it is stored in the same scope as the draft text rather
     * than in a second place with its own lifetime.
     */
    accountScope: ServerAccountScope | null;
    /** The Agent running this Session, as the catalog knows it. */
    currentAgentId: string | null;
    currentAgentLabel: string;
    /**
     * Whether this Session's runtime is alive, undefined when unknown.
     *
     * It decides how the running Agent's marker reads — running now, last used,
     * last reported — through the same owner the model list uses for the applied
     * model, so the two columns of one popover cannot claim different things.
     */
    currentAgentSessionActive?: boolean | null;
    entries: readonly ResolvedBackendCatalogEntry[];
    cliAvailabilityByAgentId?: Readonly<Partial<Record<AgentId, boolean | null>>>;
    favoriteBackendTargetKeys?: ReadonlyArray<string>;
    /**
     * The `sessions.agentSwitching` decision for this Session's server, resolved
     * by the canonical feature-decision runtime, which reads the server bit as
     * `readServerEnabledBit(...) === true` and applies the catalog's dependency
     * closure. It is required rather than defaulted because the feature is
     * server-represented and `fail_closed`: a caller that forgets it must not
     * silently get the rail.
     *
     * The gate lands here, at the one place a target Agent can be armed, so
     * there is exactly one decision-maker. A closed gate means no inspection, no
     * rail, and no armed intent — and the submit path reads only the armed
     * intent, so it cannot be reached behind a closed gate.
     */
    featureDecision: SessionAgentContinuationFeatureDecision;
    source: SessionAgentContinuationSourceState;
    /** Where continuation support is inspected, and how long an answer holds. */
    machine: SessionAgentContinuationMachineTarget;
    /**
     * What a target Agent's own model, mode and configuration detail needs to
     * resolve. Engine and model are one decision, so a target row shows the same
     * detail New Session shows for that Agent rather than prose about switching.
     */
    detail: SessionAgentPickerTargetDetailContext;
}>;

/** The canonical decision state distinguishes a real disable from unresolved scope. */
export type SessionAgentContinuationFeatureDecision = Readonly<Pick<FeatureDecision, 'state'>> | null;

export type SessionAgentPickerTargetDetailContext = Readonly<{
    settings: Settings;
    capabilityServerId: string;
    /** The Session's machine; null falls back to the Agent catalog's static models. */
    machineId: string | null;
    cwd: string | null;
    profileId?: string | null;
    accountProfileConnectedServicesV2?: AccountProfile['connectedServicesV2'];
    connectedServicesFeatureEnabled?: boolean;
    accountGroupsFeatureEnabled?: boolean;
}>;

/**
 * How the running Agent's row names itself, per applied-runtime status.
 *
 * The words carry what the glyph shows, because a glyph reaches no screen reader —
 * and `accessibilityState.selected` maps to `aria-selected`, which `role="button"`
 * silently drops. They are three states rather than one so the row cannot say
 * "Running this Session" beside a clock.
 */
const CURRENT_AGENT_ACCESSIBILITY_LABEL_KEY = {
    running: 'session.agentContinuation.currentAgentAccessibilityLabel',
    lastUsed: 'session.agentContinuation.currentAgentLastUsedAccessibilityLabel',
    lastReported: 'session.agentContinuation.currentAgentLastReportedAccessibilityLabel',
} as const satisfies Record<AppliedRuntimeStatus, string>;

/** A target Agent starts at its own defaults, exactly as New Session starts it. */
const DEFAULT_TARGET_SELECTION: SessionAgentPickerSelection = {
    modelId: 'default',
    modelLabel: null,
    sessionModeId: null,
    configOverrides: {},
};

function buildTargetSelection(
    entry: ResolvedBackendCatalogEntry,
    selection: SessionAgentPickerSelection,
    configUpdatedAt = 0,
): SessionAgentTransitionSelectionV1 {
    const overrides = buildAcpConfigOptionOverridesV1FromConfigOptions({
        configOptions: selection.configOverrides,
        updatedAt: configUpdatedAt,
    });
    return {
        v: 1,
        agentId: entry.providerAgentId,
        ...(entry.target.kind === 'configuredAcpBackend' ? { backendTarget: entry.target } : {}),
        ...(selection.modelId !== 'default' ? { modelId: selection.modelId } : {}),
        ...(selection.sessionModeId ? { acpSessionModeId: selection.sessionModeId } : {}),
        ...(overrides ? { sessionConfigOptionOverrides: overrides } : {}),
        ...(selection.connectedServices ? { connectedServices: selection.connectedServices } : {}),
    };
}

/**
 * The selection a machine inspection is asked about. Eligibility depends on the target, not on
 * which of the owner's accounts it will continue under; keeping the account out of this request
 * means choosing one neither re-asks the machine nor un-arms the switch while it answers.
 */
function buildInspectionSelection(
    entry: ResolvedBackendCatalogEntry,
    selection: SessionAgentPickerSelection,
): SessionAgentTransitionSelectionV1 {
    const { connectedServices: _connectedServices, ...rest } = selection;
    return buildTargetSelection(entry, rest);
}

function projectPersistedArmSelection(arm: ArmedAgentContinuation): SessionAgentPickerSelection {
    const selection = arm.intent.selection;
    return {
        modelId: selection.modelId ?? 'default',
        modelLabel: arm.modelLabel ?? null,
        sessionModeId: selection.acpSessionModeId ?? null,
        ...(selection.connectedServices ? { connectedServices: selection.connectedServices } : {}),
        configOverrides: Object.fromEntries(
            Object.entries(selection.sessionConfigOptionOverrides?.overrides ?? {})
                .flatMap(([configId, override]) => (
                    typeof override?.value === 'string' && override.value.trim().length > 0
                        ? [[configId, override.value.trim()] as const]
                        : []
                )),
        ),
    };
}

function buildArmedContinuation(
    entry: ResolvedBackendCatalogEntry,
    sourceAgentId: string,
    selection: SessionAgentPickerSelection,
    sourceBackendTargetKey: string | null,
): ArmedAgentContinuation {
    const sourceBackendTarget = sourceBackendTargetKey && BackendTargetKeySchema.safeParse(sourceBackendTargetKey).success
        ? parseBackendTargetKey(sourceBackendTargetKey)
        : null;
    return {
        backendTargetKey: entry.targetKey,
        modelLabel: selection.modelId !== 'default' ? selection.modelLabel ?? null : null,
        intent: {
            v: 1,
            mode: 'same_session',
            sourceAgentId,
            ...(sourceBackendTarget?.kind === 'configuredAcpBackend' ? { sourceBackendTarget } : {}),
            selection: buildTargetSelection(entry, selection, Date.now()),
        },
    };
}

/**
 * Whether this host's primary pointer can announce intent before the popover opens.
 *
 * A mouse or trackpad has to travel over the Agent chip to click it, and a keyboard
 * has to focus it, so both give the machine a head start on `session.continuation.
 * inspect` — enough for the rail to be decided in the popover's FIRST painted frame.
 * A finger has none of that: press-in is roughly one frame before the open, and the
 * answers take 250-350ms, so warming on it would put the rail's arrival back into a
 * race with the popover's mount — the resize-after-open defect, restored.
 *
 * So intent gates the question where intent is available, and where it is not the
 * question is still asked as soon as the rail is a live possibility. That is a real
 * cost on touch, and it is the smaller one: the alternative is a popover that grows
 * by the width of a rail 40ms after the reader is already looking at it.
 */
export type InSessionAgentPickerControls = Readonly<{
    /**
     * Extends the composer's own current-Agent rows with the rest of the catalog.
     * Returns the input unchanged when this Session has no other Agent to offer.
     */
    composeAgentPickerOptions: (
        currentAgentOptions: ReadonlyArray<AgentInputChipPickerOption>,
    ) => ReadonlyArray<AgentInputChipPickerOption>;
    /** The armed target, or null so the composer keeps selecting the current Agent. */
    agentPickerSelectedOptionId: string | null;
    armedContinuation: ArmedAgentContinuation['intent'] | null;
    /**
     * The stable localId the submit path must carry for {@link armedContinuation}.
     * Non-null exactly when `armedContinuation` is.
     */
    armedContinuationLocalId: string | null;
    /**
     * What the picker called the armed target's model, or null while it is on that
     * Agent's own defaults. The composer's engine chip names it.
     */
    armedContinuationModelLabel: string | null;
    /** The pre-dispatch exact input snapshot, if this arm has one. */
    armedContinuationSubmission: ArmedAgentContinuation['submission'] | null;
    /**
     * The submitted snapshot's intent, retained for reconciliation even when the
     * original next-message arm is no longer an eligible promise.
     */
    armedContinuationSubmissionIntent: ArmedAgentContinuation['intent'] | null;
    clearArmedContinuation: () => void;
    /**
     * Records which connected account the armed Agent continues under. Does nothing while no
     * Agent is armed; the account is carried by the armed intent, so it lives and dies with it.
     */
    setArmedContinuationConnectedServices: (connectedServices: ConnectedServiceBindingsV1) => void;
    /** Spends the matching live and persisted submission once canonical custody consumes it. */
    clearArmedContinuationSubmissionIfCurrent: (
        submission: SessionArmedAgentContinuationSubmission,
        armDisposition?: 'clear' | 'keep',
    ) => void;
    /** Captures the exact canonical user-message request before transition dispatch. */
    recordArmedContinuationSubmission: (submission: SessionArmedAgentContinuationSubmission) => boolean;
    /**
     * The picker descriptor became active through hover, focus, press, or an
     * overflow action. This is the single demand signal for live inspection.
     */
    onAgentPickerIntent: () => void;
    /**
     * The composer's Agent picker became visible or hidden. It scopes the rail
     * decision: one open popover keeps the one shape it opened with.
     */
    onAgentPickerVisibilityChange: (visible: boolean) => void;
}>;

type UnavailableEligibility = Extract<SessionAgentContinuationEligibility, { status: 'unavailable' }>;

type SessionAgentPickerTargetRow = Readonly<{
    entry: ResolvedBackendCatalogEntry;
    eligibility: SessionAgentContinuationEligibility;
}>;

/**
 * What the machine currently holds against this one Agent, or null when the reason
 * is a fact about the whole Session rather than about this Agent.
 *
 * It informs and never blocks: the row stays selectable, and the send reports the
 * real outcome. A Session-scoped reason is never rendered, because the picker then
 * offers no Agent rail at all.
 */
function resolveTargetRowUnavailableText(
    eligibility: UnavailableEligibility,
    agentLabel: string,
): string | null {
    if (eligibility.kind === 'continuation') {
        switch (eligibility.presentation) {
            case 'update_cli':
                return t('session.agentContinuation.unavailable.updateCli');
            case 'update_or_reconnect':
                return t('session.agentContinuation.unavailable.updateOrReconnect');
            case 'unsupported_session':
                return t('session.agentContinuation.unavailable.unsupportedSession', { agent: agentLabel });
            case 'target_unavailable':
                return t('session.agentContinuation.unavailable.targetUnavailable', { agent: agentLabel });
            case 'machine_offline':
                return t('session.agentContinuation.unavailable.updateOrReconnect');
        }
    }
    switch (eligibility.reason) {
        // Facts about this Session, decided before any target is considered.
        case 'read_only':
        case 'external_session':
            return null;
    }
}

/**
 * The in-session half of the shared Agent picker.
 *
 * It projects the same Agent catalog New Session shows, with in-session eligibility.
 * Choosing an Agent, or one of its models, *is* the choice — the same commit-on-select
 * contract every other model picker in the product follows. There is no confirm step.
 *
 * What that choice does is arm the next message, and nothing else: no request, no
 * stop, no start, no write happens until the reader actually sends. Hovering or
 * travelling over a row does nothing at all; only deliberate activation — tap, click,
 * Enter or Space — selects.
 */
export function useInSessionAgentPickerControls(
    params: UseInSessionAgentPickerControlsParams,
): InSessionAgentPickerControls {
    const { accountScope, currentAgentId, currentAgentLabel, entries, sessionId, source } = params;
    const cliAvailabilityByAgentId = params.cliAvailabilityByAgentId;
    const featureEnabled = params.featureDecision?.state === 'enabled';
    const featureDefinitelyDisabled = params.featureDecision?.state === 'disabled';
    const accountScopeKey = accountScope ? serverAccountScopeKeySuffix(accountScope) : 'local';
    const draftSessionId = sessionId.trim().length > 0 ? sessionId.trim() : null;
    // Only the persisted arm is read from the draft; text keystrokes must not render this owner.
    const persistedArmedContinuation = useExistingSessionDraftSemanticValue(
        accountScope,
        draftSessionId,
        'routing.agentContinuation',
    );

    const currentAgentAppliedStatus = resolveAppliedRuntimeStatus(params.currentAgentSessionActive);

    const [armed, setArmed] = React.useState<ArmedAgentContinuation | null>(null);
    // A submitted input remains custody even after the arm that promised a
    // next-message transition loses eligibility. It remains in the one existing
    // draft record until SessionView has reconciled canonical custody.
    const retainedSubmissionArm = armed === null && persistedArmedContinuation?.submission !== undefined
        ? persistedArmedContinuation
        : null;
    const submissionArm = armed?.submission !== undefined
        ? armed
        : retainedSubmissionArm;
    // The armed Agent is written straight through to the Session draft that already
    // holds the message it belongs to, so both halves of one composer decision have
    // one lifetime. The draft owner flushes on write; arming is a deliberate, rare
    // gesture, and the reader may leave the screen in the very next frame.
    const persistArmedContinuation = React.useCallback((next: ArmedAgentContinuation | null) => {
        if (draftSessionId === null) {
            setArmed(next);
            return;
        }
        if (next === null) {
            const persisted = readPersistedArmedContinuation(accountScope, draftSessionId);
            if (persisted?.submission !== undefined) {
                setArmed(null);
                return;
            }
            setArmed(null);
            clearPersistedArmedContinuation(accountScope, draftSessionId);
        } else {
            setArmed(next);
            writePersistedArmedContinuation(accountScope, draftSessionId, next);
        }
    }, [accountScope, draftSessionId]);
    // One-way demand for this mounted descriptor. A visible chip, keyboard focus,
    // pointer hover, press, or collapsed-overflow action all route here. Merely
    // mounting the composer never inspects its machine.
    const [pickerDemanded, setPickerDemanded] = React.useState(false);
    const signalAgentPickerIntent = React.useCallback(() => {
        setPickerDemanded(true);
    }, []);
    const targetEntries = React.useMemo(() => entries.filter((entry) => (
        entry.targetKey !== source.currentBackendTargetKey
    )), [entries, source.currentBackendTargetKey]);

    // The existing picker detail owns model/mode/config selection. Restoring an
    // arm projects into that owner instead of reconstructing a parallel choice.
    const [selectionByTargetKey, setSelectionByTargetKey] = React.useState<
        ReadonlyMap<string, SessionAgentPickerSelection>
    >(() => new Map());
    const readTargetSelection = React.useCallback(
        (targetKey: string): SessionAgentPickerSelection => (
            selectionByTargetKey.get(targetKey) ?? DEFAULT_TARGET_SELECTION
        ),
        [selectionByTargetKey],
    );
    const targetSelectionByTargetKey = React.useMemo(() => new Map(
        targetEntries.map((entry) => [
            entry.targetKey,
            buildInspectionSelection(entry, readTargetSelection(entry.targetKey)),
        ] as const),
    ), [readTargetSelection, targetEntries]);

    // A Session that cannot continue with any Agent asks its machine nothing, and
    // target-specific support comes only from its exact machine inspection.
    const sessionReason = resolveSessionAgentContinuationSessionReason(source);
    const inspectableTargetSelections = React.useMemo(() => (
        sessionReason === null && featureEnabled && source.storageKind !== 'direct'
            ? targetEntries
                .map((entry) => targetSelectionByTargetKey.get(entry.targetKey))
                .filter((selection): selection is SessionAgentTransitionSelectionV1 => selection !== undefined)
            : []
    ), [featureEnabled, sessionReason, source.storageKind, targetEntries, targetSelectionByTargetKey]);

    // Inspect only after this descriptor is approached or opened. The batch owner
    // still asks every currently visible target together, and keeps the released
    // single-target RPC solely as its old-daemon fallback.
    const inspections = useSessionContinuationInspections({
        sessionId,
        machine: params.machine,
        machinePresence: source.machinePresence,
        targetSelections: inspectableTargetSelections,
        demanded: inspectableTargetSelections.length > 0
            && (pickerDemanded || persistedArmedContinuation !== undefined),
    });
    const readInspection = inspections.read;

    const targetRows = React.useMemo<readonly SessionAgentPickerTargetRow[]>(() => (
        targetEntries.map((entry) => ({
            entry,
            eligibility: resolveSessionAgentContinuationEligibility({
                entry,
                source,
                inspection: readInspection(buildInspectionSelection(entry, readTargetSelection(entry.targetKey))),
                cliAvailable: entry.builtInAgentId ? cliAvailabilityByAgentId?.[entry.builtInAgentId] : null,
            }),
        }))
    ), [cliAvailabilityByAgentId, readInspection, readTargetSelection, source, targetEntries]);

    // Every other Agent is always offered. What the machine says about a target is
    // shown on its row and never removes the choice: a Session whose Agent or account
    // has gone away must stay able to move to another one. A choice the machine then
    // refuses is reported by the send itself, which keeps the message and the arm.
    //
    // Because this no longer waits on the network, an open popover cannot change shape.
    const railOffersRows = featureEnabled
        && currentAgentId !== null
        && targetRows.length > 0
        && sessionReason === null;
    const onAgentPickerVisibilityChange = React.useCallback((visible: boolean) => {
        if (visible) signalAgentPickerIntent();
    }, [signalAgentPickerIntent]);

    const armMayRemain = !featureDefinitelyDisabled
        && (!featureEnabled || railOffersRows);

    // An armed choice belongs to one Session, one running Agent and one open feature
    // gate. If any established fact changes
    // underneath the composer the intent is stale and must not silently survive —
    // the submit path reads this value and nothing else, so an arm that outlives a
    // closing gate is the gate bypassed.
    //
    const armScopeKey = `${accountScopeKey}:${featureDefinitelyDisabled ? 'disabled' : 'not-disabled'}:${armMayRemain ? 'rail' : 'norail'}:${sessionId} ${source.currentBackendTargetKey ?? ''}`;
    const armScopeRef = React.useRef({ key: armScopeKey, accountScope });
    // A render may not write to storage, so the invalidation records the fact and
    // the reconciler below compare-clears the old scope's persisted half with
    // the live one. It must never write into the newly active Account scope.
    const invalidatedArmRef = React.useRef<Readonly<{
        accountScope: ServerAccountScope | null;
        arm: ArmedAgentContinuation;
    }> | null>(null);
    if (armScopeRef.current.key !== armScopeKey) {
        const previousScope = armScopeRef.current;
        armScopeRef.current = { key: armScopeKey, accountScope };
        if (armed !== null) {
            setArmed(null);
            invalidatedArmRef.current = { accountScope: previousScope.accountScope, arm: armed };
        }
    }

    const clearArmedContinuation = React.useCallback(() => {
        persistArmedContinuation(null);
    }, [persistArmedContinuation]);

    // Settle both projections of the issued submission. A definitive refusal
    // releases its input snapshot while keeping the choice available to edit.
    const clearArmedContinuationSubmissionIfCurrent = React.useCallback((
        expected: SessionArmedAgentContinuationSubmission,
        armDisposition: 'clear' | 'keep' = 'clear',
    ): void => {
        const persisted = draftSessionId === null
            ? undefined
            : readPersistedArmedContinuation(accountScope, draftSessionId);
        const persistedMatches = persisted?.submission?.localId === expected.localId;
        const settle = (current: ArmedAgentContinuation): ArmedAgentContinuation | null => {
            if (armDisposition === 'clear') return null;
            const { submission: _submission, ...choice } = current;
            return choice;
        };
        if (persistedMatches && draftSessionId !== null) {
            const next = settle(persisted);
            if (next) writePersistedArmedContinuation(accountScope, draftSessionId, next);
            else clearPersistedArmedContinuation(accountScope, draftSessionId);
        }
        setArmed((current) => current?.submission?.localId === expected.localId ? settle(current) : current);
    }, [accountScope, draftSessionId]);

    // The submission identity for the armed choice, derived from the choice
    // itself rather than minted at whichever affordance established it.
    //
    // It is the transition's dedupe key, divider correlation key and draft
    // compare-clear key, so its lifetime has to be exactly the lifetime of one
    // armed choice: stable across re-renders, so retrying the same armed switch
    // after an unknown outcome re-admits ONE message instead of sending a second
    // copy, and replaced the moment the reader picks a different Agent, model,
    // mode or configuration, because that is a different switch.
    //
    // It identifies the transition. An edited composer keeps this localId, but
    // its first exact wire input is retained inside the arm and reused on retry;
    // localId alone is not a differing-content guard at the server boundary.
    const armedIdentityKey = armed === null ? null : buildArmedContinuationIdentityKey(armScopeKey, armed);
    const armedLocalIdRef = React.useRef<Readonly<{ key: string; localId: string }> | null>(null);
    if (armedIdentityKey === null) {
        armedLocalIdRef.current = null;
    } else if (armedLocalIdRef.current?.key !== armedIdentityKey) {
        armedLocalIdRef.current = { key: armedIdentityKey, localId: randomUUID() };
    }
    const armedContinuationLocalId = armedLocalIdRef.current?.localId ?? null;

    const recordArmedContinuationSubmission = React.useCallback((submission: SessionArmedAgentContinuationSubmission): boolean => {
        if (!featureEnabled || armed === null) return false;
        if (armedLocalIdRef.current?.localId !== submission.localId) return false;
        // A stable localId describes one logical transition. Preserve its first
        // exact snapshot so a later edited retry cannot compare-clear newer
        // composer values if canonical custody reports the original input.
        if (armed.submission !== undefined) return true;
        persistArmedContinuation({ ...armed, submission });
        return true;
    }, [armed, featureEnabled, persistArmedContinuation]);

    // Restoring an arm is not rehydrating it. An armed choice is only meaningful
    // in the context it was made in, and persistence must not defeat the scope
    // that protects it: the gate has to still be open, the Session has to still
    // run the Agent the arm was formed against, and the exact row it was chosen
    // from has to still be offered. The machine's current opinion of that target
    // is deliberately not a condition; the send reports it.
    //
    // A closed gate is deliberately NOT treated as proof of staleness. The feature
    // decision fails closed, so an unresolved one looks exactly like a disabled
    // one; the arm is simply not restored, and it is re-validated properly on the
    // next visit where the gate is genuinely open.
    const reconciledArmScopeKeyRef = React.useRef<string | null>(null);
    React.useEffect(() => {
        if (draftSessionId === null) return;

        const invalidation = invalidatedArmRef.current;
        if (invalidation !== null) {
            invalidatedArmRef.current = null;
            reconciledArmScopeKeyRef.current = armScopeKey;
            const persisted = readPersistedArmedContinuation(invalidation.accountScope, draftSessionId);
            if (isSameArmedContinuation(persisted, invalidation.arm) && persisted?.submission === undefined) {
                clearPersistedArmedContinuation(invalidation.accountScope, draftSessionId);
            }
            return;
        }

        if (featureDefinitelyDisabled) {
            reconciledArmScopeKeyRef.current = armScopeKey;
            const persisted = readPersistedArmedContinuation(accountScope, draftSessionId);
            if (persisted?.submission === undefined && typeof persisted !== 'undefined') {
                clearPersistedArmedContinuation(accountScope, draftSessionId);
            }
            return;
        }

        if (reconciledArmScopeKeyRef.current === armScopeKey) return;
        if (!featureEnabled || currentAgentId === null) return;
        if (armed !== null) return;

        const persisted = readPersistedArmedContinuation(accountScope, draftSessionId);
        if (typeof persisted === 'undefined') return;

        const persistedTargetSelection = projectPersistedArmSelection(persisted);
        const inspectedSelection = targetSelectionByTargetKey.get(persisted.backendTargetKey);
        const entryForPersistedArm = targetEntries.find((entry) => entry.targetKey === persisted.backendTargetKey);
        // The account is not part of what was inspected, so a restored arm that carries one must
        // still be projected into the picker selection or the next model change would drop it.
        const restoredAccountDiffers = JSON.stringify(readTargetSelection(persisted.backendTargetKey).connectedServices ?? null)
            !== JSON.stringify(persistedTargetSelection.connectedServices ?? null);
        if (
            entryForPersistedArm !== undefined
            && (
                restoredAccountDiffers
                || JSON.stringify(inspectedSelection) !== JSON.stringify(buildInspectionSelection(entryForPersistedArm, persistedTargetSelection))
            )
        ) {
            setSelectionByTargetKey((current) => {
                const next = new Map(current);
                next.set(persisted.backendTargetKey, persistedTargetSelection);
                return next;
            });
            return;
        }

        const row = targetRows.find(({ entry }) => entry.targetKey === persisted.backendTargetKey);
        const stillHonourable = row !== undefined
            && railOffersRows
            && row.entry.providerAgentId === persisted.intent.selection.agentId
            && persisted.intent.sourceAgentId === currentAgentId
            && (persisted.intent.selection.backendTarget === undefined
                ? row.entry.target.kind === 'builtInAgent'
                : buildBackendTargetKey(persisted.intent.selection.backendTarget) === row.entry.targetKey)
            && (persisted.intent.sourceBackendTarget === undefined
                ? !source.currentBackendTargetKey?.startsWith('acpBackend:')
                : buildBackendTargetKey(persisted.intent.sourceBackendTarget) === source.currentBackendTargetKey);
        if (stillHonourable) {
            if (persisted.submission) {
                armedLocalIdRef.current = {
                    key: buildArmedContinuationIdentityKey(armScopeKey, persisted),
                    localId: persisted.submission.localId,
                };
            }
            reconciledArmScopeKeyRef.current = armScopeKey;
            setArmed(persisted);
            return;
        }
        reconciledArmScopeKeyRef.current = armScopeKey;
        if (persisted.submission === undefined) {
            clearPersistedArmedContinuation(accountScope, draftSessionId);
        }
    }, [
        accountScope,
        armScopeKey,
        armed,
        currentAgentId,
        draftSessionId,
        featureEnabled,
        featureDefinitelyDisabled,
        persistedArmedContinuation,
        railOffersRows,
        readTargetSelection,
        targetEntries,
        targetRows,
        targetSelectionByTargetKey,
        source.currentBackendTargetKey,
    ]);

    const armedTargetKey = featureEnabled ? armed?.backendTargetKey ?? null : null;

    // Choosing is arming. The machine's answer about the target does not gate it.
    const armExactSelection = React.useCallback((
        entry: ResolvedBackendCatalogEntry,
        sourceAgentId: string,
        selection: SessionAgentPickerSelection,
    ) => {
        persistArmedContinuation(buildArmedContinuation(entry, sourceAgentId, selection, source.currentBackendTargetKey));
    }, [persistArmedContinuation, source.currentBackendTargetKey]);

    // The owner's pre-Continue choice of which connected account the armed Agent continues under.
    // It rides the same armed intent (and so the same draft) as the model. The account is not part
    // of the machine inspection, so the existing arm stays valid for the same target: it is updated
    // in place rather than re-evaluated, which means this never re-asks the machine and never
    // un-arms the switch, even while a re-inspection of that same target is still in flight (an
    // unarmed window would send the next message to the source Agent). Whether an armed target is
    // later refused is decided exactly as it is for a model change; this does not alter that.
    const setArmedContinuationConnectedServices = React.useCallback((connectedServices: ConnectedServiceBindingsV1) => {
        if (armed === null) return;
        // The account is part of the arm's identity. Once a submission is issued, re-arming would
        // mint a new localId and drop the issued input, so custody could no longer spend or retry
        // the transition it issued. The choice is final until that submission is resolved.
        if (armed.submission !== undefined) return;
        const entry = targetEntries.find((candidate) => candidate.targetKey === armed.backendTargetKey);
        if (!entry) return;
        const next: SessionAgentPickerSelection = { ...projectPersistedArmSelection(armed), connectedServices };
        setSelectionByTargetKey((current) => {
            const nextMap = new Map(current);
            nextMap.set(entry.targetKey, next);
            return nextMap;
        });
        persistArmedContinuation(buildArmedContinuation(entry, armed.intent.sourceAgentId, next, source.currentBackendTargetKey));
    }, [armed, persistArmedContinuation, source.currentBackendTargetKey, targetEntries]);

    const targetOptions = React.useMemo(() => {
        // A retained submitted snapshot is already in custody reconciliation. It
        // is not a next-message arm, and offering another one before the existing
        // localId is spent could overwrite the only retry identity.
        if (!featureEnabled || !railOffersRows || retainedSubmissionArm !== null) return [];
        // A continuation intent has to name the Agent it leaves. The rail decision
        // already proves one exists; the proof is re-established here as a value the
        // nested callbacks can carry.
        const sourceAgentId = currentAgentId;
        if (sourceAgentId === null) return [];
        const eligibilityByTargetKey = new Map(
            targetRows.map(({ entry, eligibility }) => [entry.targetKey, eligibility] as const),
        );
        return buildSessionAgentPickerOptions({
            entries: targetEntries,
            favoriteBackendTargetKeys: params.favoriteBackendTargetKeys ?? [],
            resolvePresentation: (entry) => {
                const eligibility = eligibilityByTargetKey.get(entry.targetKey);
                // Every row is selectable. A target the machine has something
                // against is only greyed, and says why once, in the detail pane.
                // No subtitle for the armed row either: a second line wraps in the
                // rail and breaks its rhythm, which is exactly why the running row
                // lost its own. The checkmark carries the choice visually and the
                // accessible name carries it in words — one pattern, both rows.
                return {
                    accessibilityLabel: entry.targetKey === armedTargetKey
                        ? t('session.agentContinuation.armedAccessibilityLabel', { agent: entry.title })
                        : undefined,
                    disabled: false,
                    muted: eligibility?.status === 'unavailable',
                };
            },
            resolveBehavior: ({ entry }) => {
                const eligibility = eligibilityByTargetKey.get(entry.targetKey);
                const unavailableText = eligibility?.status === 'unavailable'
                    ? resolveTargetRowUnavailableText(eligibility, entry.title)
                    : null;
                const disclosure = params.source.hasConversationToCarry
                    ? t('session.agentContinuation.detailDescription')
                    : t('session.agentContinuation.detailDescriptionEmpty');
                return {
                    detailTitle: t('session.agentContinuation.detailTitle', { agent: entry.title }),
                    // This Agent's own models, thinking tiers and configuration, from
                    // the same owner New Session uses. The continuation meaning rides
                    // the model section's single subtitle line rather than a paragraph
                    // of prose above an empty pane.
                    deferRenderDetailContent: true,
                    deferredDetailContentCacheKey: `session-continuation-engine:${entry.targetKey}${unavailableText ? `:${unavailableText}` : ''}`,
                    renderDetailContent: () => buildSessionAgentPickerDetailContent({
                        backendTarget: entry.target,
                        selectedMachineId: params.detail.machineId,
                        capabilityServerId: params.detail.capabilityServerId,
                        cwd: params.detail.cwd,
                        profileId: params.detail.profileId ?? null,
                        connectedServices: resolveNewSessionConnectedServicesBindingsForAgent({
                            agentId: entry.providerAgentId,
                            agentCore: getAgentCore(entry.providerAgentId),
                            agentOptionState: null,
                            accountProfileConnectedServicesV2: params.detail.accountProfileConnectedServicesV2 ?? [],
                            settings: params.detail.settings,
                            connectedServicesFeatureEnabled: params.detail.connectedServicesFeatureEnabled === true,
                            accountGroupsFeatureEnabled: params.detail.accountGroupsFeatureEnabled === true,
                        }).connectedServicesBindingsPayload,
                        settings: params.detail.settings,
                        // The same disclosure, told truthfully for this Session:
                        // an empty transcript has no conversation to carry, so the
                        // line keeps only the half that still holds.
                        modelSummary: unavailableText ? `${unavailableText} ${disclosure}` : disclosure,
                        selection: readTargetSelection(entry.targetKey),
                        onSelectionChange: (next) => {
                            setSelectionByTargetKey((current) => {
                                const nextMap = new Map(current);
                                nextMap.set(entry.targetKey, next);
                                return nextMap;
                            });
                            // Re-arm rather than announce: the model row's own selected
                            // state is the feedback here, exactly as in every sibling
                            // picker, and re-speaking on each model tap would nag. The
                            // submission identity is derived from the intent, so it
                            // re-mints itself for what is genuinely a different switch.
                            armExactSelection(entry, sourceAgentId, next);
                        },
                    }),
                    // Fired on deliberate activation of the row — tap, click, Enter or
                    // Space — never on hover or pointer travel.
                    onSelectImmediate: () => {
                        armExactSelection(entry, sourceAgentId, readTargetSelection(entry.targetKey));
                        // The one thing a vanished confirm step would otherwise cost a
                        // screen-reader user: what just changed, and that nothing was sent.
                        announceAccessibilityMessage(
                            t('session.agentContinuation.announcement', { agent: entry.title }),
                        );
                    },
                    // The row opens its own model list in place; closing here would
                    // make the Agent choice and the model choice two separate trips.
                    closeOnSelectImmediate: false,
                };
            },
        });
    }, [
        armedTargetKey,
        currentAgentId,
        featureEnabled,
        params.detail,
        params.favoriteBackendTargetKeys,
        armExactSelection,
        railOffersRows,
        readTargetSelection,
        retainedSubmissionArm,
        targetEntries,
        targetRows,
    ]);

    // An armed row only stays selected while the catalog still offers it, so a target
    // that disappears cannot leave the composer pointing at an Agent that is gone.
    const { agentPickerSelectedOptionId } = useSessionAgentPickerControls({
        options: targetOptions,
        preferredOptionId: armedTargetKey,
    });

    const currentEntry = entries.find((entry) => entry.targetKey === source.currentBackendTargetKey);
    const currentCliMissing = Boolean(currentEntry?.builtInAgentId
        && cliAvailabilityByAgentId?.[currentEntry.builtInAgentId] === false);

    const composeAgentPickerOptions = React.useCallback((
        currentAgentOptions: ReadonlyArray<AgentInputChipPickerOption>,
    ): ReadonlyArray<AgentInputChipPickerOption> => {
        if (targetOptions.length === 0) return currentCliMissing
            ? currentAgentOptions.map((option) => ({ ...option, muted: true }))
            : currentAgentOptions;
        return [
            ...currentAgentOptions.map((option) => ({
                ...option,
                ...(currentCliMissing ? { muted: true } : {}),
                // One checkmark, on the selection — the same shape every sibling model
                // picker uses. Once the selection MOVES, though, the running Agent is
                // left with nothing at all, and "which Agent is running right now" is a
                // question the send button cannot answer. So this row takes the marker
                // the model list has always drawn beside the Session's applied model:
                // the same glyph, from the same owner, in the checkmark's own slot.
                //
                // No visible subtitle: a second line wrapped and broke the rail's
                // rhythm. A glyph is not an accessible state either, so the fact travels
                // in the accessible name — "Running this Session." against the armed
                // row's "Selected for your next message."
                ...(armedTargetKey !== null
                    ? {
                        statusMarker: (
                            <Icon
                                name={APPLIED_RUNTIME_MARKER_ICON[currentAgentAppliedStatus]}
                                size={APPLIED_RUNTIME_MARKER_RAIL_SIZE}
                                testID="agent-input-chip-picker.running-agent-marker"
                            />
                        ),
                    }
                    : {}),
                accessibilityLabel: t(
                    CURRENT_AGENT_ACCESSIBILITY_LABEL_KEY[currentAgentAppliedStatus],
                    { agent: currentAgentLabel },
                ),
                // Going back to the running Agent is the same gesture as choosing any
                // other one: select its row. That replaces the separate "keep" button,
                // which was the same redundant confirm step as the removed apply — and
                // it composes with whatever the composer's own row already does, rather
                // than displacing it.
                onSelectImmediate: () => {
                    option.onSelectImmediate?.();
                    clearArmedContinuation();
                },
            })),
            ...targetOptions,
        ];
    }, [armedTargetKey, clearArmedContinuation, currentAgentAppliedStatus, currentAgentLabel, currentCliMissing, targetOptions]);

    return {
        composeAgentPickerOptions,
        agentPickerSelectedOptionId,
        armedContinuation: featureEnabled ? armed?.intent ?? null : null,
        armedContinuationLocalId: featureEnabled ? armedContinuationLocalId : null,
        armedContinuationModelLabel: featureEnabled ? armed?.modelLabel ?? null : null,
        armedContinuationSubmission: submissionArm?.submission ?? null,
        armedContinuationSubmissionIntent: submissionArm?.intent ?? null,
        clearArmedContinuationSubmissionIfCurrent,
        clearArmedContinuation,
        setArmedContinuationConnectedServices,
        recordArmedContinuationSubmission,
        onAgentPickerIntent: signalAgentPickerIntent,
        onAgentPickerVisibilityChange,
    };
}
