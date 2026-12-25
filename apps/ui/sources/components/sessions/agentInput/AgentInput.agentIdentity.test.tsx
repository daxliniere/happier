import * as React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';

import type { AgentInputChipPickerOption } from './components/AgentInputChipPickerTypes';
import { getAgentCore } from '@/agents/catalog/catalog';
import { findTestInstanceByTypeContainingText, renderScreen } from '@/dev/testkit';
import { installAgentInputAssetLoader, installAgentInputCommonModuleMocks } from './agentInputTestHelpers';

installAgentInputCommonModuleMocks({
    text: async () => {
        const { createTextModuleMock } = await import('@/dev/testkit');
        return createTextModuleMock({ translate: (key, params) => `${key} ${String(params?.agent ?? '')}` });
    },
    storage: async (importOriginal) => await importOriginal(),
});
beforeEach(installAgentInputAssetLoader);

const codexMetadata = {
    path: '/repo', host: 'test.local',
    flavor: 'claude',
    agentRuntimeDescriptorV1: { v: 1, providerId: 'codex', provider: { backendMode: 'mcp' } },
} as const;

// Load the composer before test timing; the first import traverses the full UI graph on this shared host.
const { AgentInput } = await import('./AgentInput');

function composer(overrides: Partial<React.ComponentProps<typeof AgentInput>> = {}) {
    return <AgentInput
        value=""
        onSend={() => {}}
        onChangeText={() => {}}
        placeholder="Message"
        autocompleteKinds={[]}
        autocompleteSuggestions={async () => []}
        agentType="codex"
        onAgentClick={() => {}}
        metadata={codexMetadata}
        {...overrides}
    />;
}

async function renderComposer(overrides: Partial<React.ComponentProps<typeof AgentInput>> = {}) {
    return renderScreen(composer(overrides));
}

function readEngineAgent(screen: Awaited<ReturnType<typeof renderComposer>>) {
    return screen.tree.root.findAllByProps({ testID: 'agent-input-agent-chip-logo' })
        .find((icon) => Object.hasOwn(icon.props, 'agentId'))?.props.agentId;
}

describe('AgentInput agent identity', () => {
    it('does not present a policy fallback as the identity of an unknown existing Session', async () => {
        const screen = await renderComposer({
            sessionId: 'unknown-session', agentType: 'claude',
            metadata: { path: '/repo', host: 'test.local' },
        });
        expect(readEngineAgent(screen)).toBeNull();
    });

    it('keeps the unknown Session badge while Continue names the armed provider', async () => {
        const screen = await renderComposer({
            sessionId: 'unknown-session', agentType: 'claude',
            metadata: { path: '/repo', host: 'test.local' },
            armedContinuationTarget: { agentId: 'codex', label: 'Codex' },
        });
        expect(readEngineAgent(screen)).toBeNull();
        expect(screen.findByTestId('session-composer-send')?.props.accessibilityLabel).toBe('session.agentContinuation.sendLabel Codex');
    });

    it('does not replace Codex with stale Claude flavor', async () => {
        expect(readEngineAgent(await renderComposer())).toBe('codex');
    });

    it('retains the selected new-session Agent without metadata', async () => {
        expect(readEngineAgent(await renderComposer({ metadata: null }))).toBe('codex');
    });

    it('names the applied model on the closed engine chip, whatever model is selected next', async () => {
        const props = {
            sessionId: 'running-session',
            sessionActive: true,
            modelMode: 'default',
            onModelModeChange: () => {},
            modelOptionsOverride: [
                { value: 'default', label: 'Use CLI settings', description: '' },
                { value: 'model-a', label: 'Model A', description: '' },
                { value: 'model-b', label: 'Model B', description: '' },
            ],
        } satisfies Partial<React.ComponentProps<typeof AgentInput>>;
        const observed = (modelId: string, updatedAt: number) => ({
            ...codexMetadata,
            sessionAppliedModelV1: { v: 1, provider: 'codex', modelId, updatedAt },
        } as const);

        const screen = await renderComposer(props);
        const expectChipLabel = (label: string) => {
            const chip = screen.findByTestId('agent-input-agent-chip');
            expect(chip && findTestInstanceByTypeContainingText(chip, 'Text', label)).toBeTruthy();
        };
        // Nothing applied yet: the badge names the running provider, not the selection.
        expectChipLabel(getAgentCore('codex').displayNameKey);

        await screen.update(composer({ ...props, metadata: observed('model-a', 1) }));
        expectChipLabel('Model A');

        await screen.update(composer({ ...props, metadata: observed('model-b', 2) }));
        expectChipLabel('Model B');

        await screen.update(composer({ ...props, metadata: observed('model-b', 2), modelMode: 'model-a' }));
        expectChipLabel('Model B');

        await screen.update(composer({ ...props, metadata: observed('model-b', 2), sessionActive: false }));
        expectChipLabel('Model B');
    });

    it.each([['codex', 'claude'], ['claude', 'codex']] as const)('keeps %s distinct after arming %s', async (source, target) => {
        let rows: readonly AgentInputChipPickerOption[] = [];
        const composeAgentPickerOptions = (current: readonly AgentInputChipPickerOption[]) => {
            rows = current;
            return [...current, { id: target, label: target, renderDetailContent: () => null }];
        };
        await renderComposer({
            agentType: source,
            agentLabel: target,
            metadata: { path: '/repo', host: 'test.local', flavor: source },
            armedContinuationTarget: { agentId: target, label: target },
            composeAgentPickerOptions,
        });
        expect(rows[0]?.id).toBe(`engine:${source}`);
        const icon = rows[0]?.icon;
        if (!React.isValidElement<{ agentId: string }>(icon)) throw new Error('Expected a provider icon');
        expect(icon.props.agentId).toBe(source);
        expect(rows[0]?.label).not.toBe(target);
    });

    it('keeps the running provider on the badge when another provider is armed', async () => {
        expect(readEngineAgent(await renderComposer({
            sessionId: 'session-1',
            armedContinuationTarget: { agentId: 'claude', label: 'Claude' },
        }))).toBe('codex');
    });
});
