import * as React from 'react';
import { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushHookEffects, renderScreen } from '@/dev/testkit';
import { installCapabilitiesOpsModuleMock } from '@/dev/testkit/mocks/capabilities';
import { installStorageModuleStub } from '@/dev/testkit/mocks/storage';
import { resetDynamicModelProbeCacheForTests } from '@/sync/domains/models/dynamicModelProbeCache';
import { getModelOptionsForSession, isModelSelectableForSession } from '@/sync/domains/models/modelOptions';
import { getStorage } from '@/sync/domains/state/storageStore';
import { AgentInputEngineDetail } from './AgentInputEngineDetail';
import { AgentInputModelDiscoveryDetail, type AgentInputModelDetailState } from './AgentInputModelDiscoveryDetail';

const invoke = vi.hoisted(() => vi.fn());
const hiddenModels = vi.hoisted(() => ({ value: [] as { backendTargetKey: string; modelId: string }[] }));
vi.mock('@/sync/domains/state/storage', () => installStorageModuleStub({
    useSetting: () => hiddenModels.value,
})());
vi.mock('@/sync/ops/capabilities', (importOriginal) => installCapabilitiesOpsModuleMock({ machineCapabilitiesInvoke: invoke })(importOriginal));

const discovery = {
    backendTarget: { kind: 'builtInAgent' as const, agentId: 'codex' as const },
    selectedMachineId: 'machine-session', capabilityServerId: 'server-session', cwd: '/session', profileId: 'profile-session',
    probeContext: { cacheKeySuffixParts: ['acp'], capabilityParams: { runtimeKindOverride: 'acp' } },
    connectedServices: { v: 1 as const, bindingsByServiceId: {
        'openai-codex': { source: 'connected' as const, selection: 'profile' as const, profileId: 'account-session' },
    } },
};
const models = getModelOptionsForSession('codex', null);
const result = (id: string) => ({ supported: true, response: { ok: true, result: { availableModels: [{ id, name: id }], supportsFreeform: false } } });

describe('AgentInputModelDiscoveryDetail', () => {
    beforeEach(() => {
        invoke.mockReset();
        hiddenModels.value = [];
        resetDynamicModelProbeCacheForTests();
    });

    it('renders the saved backend order and restores a hidden model to its saved position', async () => {
        const store = getStorage();
        const previousSettings = store.getState().settings;
        store.setState({ settings: {
            ...previousSettings,
            modelOrderByBackendTargetKeyV1: { 'agent:codex': ['third', 'second', 'first'], 'agent:claude': ['first', 'second', 'third'] },
        } });
        hiddenModels.value = [{ backendTargetKey: 'agent:codex', modelId: 'second' }];
        const picker = <AgentInputEngineDetail
            backendTargetKey="agent:codex"
            modelOptions={['default', 'first', 'second', 'third', 'new'].map((value) => ({ value, label: value, description: '' }))}
            onSelectModel={() => {}}
        />;
        const screen = await renderScreen(picker);
        const optionIds = () => {
            const columns = screen.tree.root.findAll((node) => (
                typeof node.type === 'string' && node.props.testID?.startsWith('model-picker-overlay-column:')
            ));
            return columns.flatMap((column, columnIndex) => column.findAll((node) => (
                typeof node.type === 'string' && node.props.testID?.startsWith('model-picker-overlay-option:')
            )).map((node, rowIndex) => ({ id: node.props.testID.split(':')[1], index: rowIndex * columns.length + columnIndex })))
                .sort((left, right) => left.index - right.index).map(({ id }) => id);
        };
        try {
            expect(optionIds()).toEqual(['default', 'third', 'first', 'new']);
            hiddenModels.value = [];
            await screen.update(React.cloneElement(picker));
            expect(optionIds()).toEqual(['default', 'third', 'second', 'first', 'new']);
        } finally {
            await screen.unmount();
            store.setState({ settings: previousSettings });
        }
    });

    it('keeps the requested model applicable while removing it from the refreshed running-session picker', async () => {
        const modelId = 'vendor/legacy-model';
        const onSelect = vi.fn();
        hiddenModels.value = [{ backendTargetKey: 'agent:codex', modelId }];
        invoke.mockResolvedValueOnce(result(modelId)).mockResolvedValueOnce(result('replacement'));
        let state: AgentInputModelDetailState | undefined;
        const screen = await renderScreen(
            <AgentInputModelDiscoveryDetail
                agentId="codex"
                metadata={null}
                modelOptions={models}
                selectedModelId={modelId}
                discovery={() => discovery}
                renderDetail={(next) => {
                    state = next;
                    return <AgentInputEngineDetail
                        backendTargetKey={next.backendTargetKey}
                        modelOptions={next.modelOptions}
                        modelProbe={next.probe}
                        selectedModelId={modelId}
                        canEnterCustomModel
                        onSelectModel={onSelect}
                    />;
                }}
            />,
        );
        await flushHookEffects();
        expect(isModelSelectableForSession('codex', null, modelId, state?.modelOptionsContext)).toBe(true);
        expect(screen.findByTestId(`model-picker-overlay-option:${modelId}`)).toBeNull();
        expect(screen.findByTestId('model-picker-overlay-custom-input')).toBeNull();

        await act(async () => { state?.probe?.onRefresh?.(); });
        expect(screen.findByTestId('model-picker-overlay-option:replacement')).toBeTruthy();
        expect(screen.findByTestId(`model-picker-overlay-option:${modelId}`)).toBeNull();
        expect(isModelSelectableForSession('codex', null, modelId, state?.modelOptionsContext)).toBe(true);
        await screen.unmount();
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('discovers only while mounted, keeps rows during forced refresh and passes the same catalog to selection validation', async () => {
        let state: AgentInputModelDetailState | undefined;
        let finish: ((value: ReturnType<typeof result>) => void) | undefined;
        invoke.mockResolvedValueOnce(result('fresh-1')).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
        const detail = <AgentInputModelDiscoveryDetail agentId="codex" metadata={null} modelOptions={models} discovery={() => discovery} renderDetail={(next) => { state = next; return null; }} />;
        const screen = await renderScreen(<React.Fragment />);
        expect(invoke).not.toHaveBeenCalled();
        await screen.update(detail);
        await flushHookEffects();
        expect(invoke).toHaveBeenCalledTimes(1);
        expect(state?.modelOptions.some((option) => option.value === 'fresh-1')).toBe(true);
        expect(isModelSelectableForSession('codex', null, 'fresh-1', state?.modelOptionsContext)).toBe(true);
        await act(async () => { state?.probe?.onRefresh?.(); });
        expect(state?.modelOptions.some((option) => option.value === 'fresh-1')).toBe(true);
        expect(invoke.mock.calls[1]?.[1].params.bypassCache).toBe(true);
        await act(async () => { finish?.(result('fresh-2')); });
        expect(state?.modelOptions.some((option) => option.value === 'fresh-2')).toBe(true);
        expect(invoke.mock.calls[0]?.[0]).toBe('machine-session');
        expect(invoke.mock.calls[0]?.[1].params).toMatchObject({
            backendTarget: discovery.backendTarget, cwd: '/session', profileId: 'profile-session',
            connectedServices: discovery.connectedServices, runtimeKindOverride: 'acp',
        });
        expect(invoke.mock.calls[0]?.[2]).toEqual({ serverId: 'server-session' });
        await screen.unmount();
    });
    it('stops transient retries when the detail closes and leaves read-only discovery idle', async () => {
        vi.useFakeTimers();
        try {
            invoke.mockResolvedValue({ supported: true, response: { ok: true, result: {
                availableModels: [{ id: 'temporary', name: 'Temporary' }], supportsFreeform: false,
                cacheable: false, source: 'static',
            } } });
            const screen = await renderScreen(<AgentInputModelDiscoveryDetail agentId="codex" metadata={null}
                modelOptions={models} discovery={() => discovery} renderDetail={() => null} />);
            expect(invoke).toHaveBeenCalledTimes(1);
            await screen.update(<React.Fragment />);
            await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
            expect(invoke).toHaveBeenCalledTimes(1);
            await screen.update(<AgentInputModelDiscoveryDetail agentId="codex" metadata={null}
                modelOptions={models} discovery={() => ({ ...discovery, enabled: false })} renderDetail={() => null} />);
            expect(invoke).toHaveBeenCalledTimes(1);
            await screen.unmount();
        } finally {
            vi.useRealTimers();
        }
    });

});
