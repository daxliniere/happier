import { expect, it, vi } from 'vitest';

import type { AgentState } from '@/api/types';
import { createTestAcpRuntime } from '@/testkit/backends/acpRuntime';
import { createApprovedPermissionHandler } from '@/testkit/backends/permissionHandler';
import { createBasicSessionClient } from '@/testkit/backends/sessionFixtures';
import { MessageBuffer } from '@/ui/ink/messageBuffer';

import { createDevinBackend } from './backend';

// Observed with Devin CLI 3000.18.2: a mid-turn prompt that carries a client message ID is
// echoed immediately as a user_message_chunk with that ID, while every prompt RPC stays open
// until the shared turn ends and then returns the same result. Deliver the steer responses
// first to exercise the race with primary prompt usage accounting.
const peer = `
  const lines = require('node:readline').createInterface({ input: process.stdin });
  const send = body => console.log(JSON.stringify({ jsonrpc: '2.0', ...body }));
  const idKey = 'cognition.ai/clientMessageId';
  let primary;
  const steers = [];
  lines.on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (id == null) return;
    if (method === 'initialize') {
      const _meta = process.argv[1] === 'yes' ? { 'cognition.ai/midTurnPrompts': true } : {};
      send({ id, result: { protocolVersion: 1, agentCapabilities: { _meta }, authMethods: [] } });
    } else if (method === 'session/new') {
      send({ id, result: { sessionId: 'test' } });
    } else if (method === 'session/prompt') {
      if (params.prompt[0].text === 'reject') {
        send({ id, error: { code: -32602, message: 'steer rejected' } });
        return;
      }
      const text = params.prompt[0].text;
      const messageId = text === 'unmatched' ? 'another-message' : params._meta?.[idKey];
      if (messageId) send({ method: 'session/update', params: { sessionId: params.sessionId,
        update: { sessionUpdate: 'user_message_chunk', content: params.prompt[0], _meta: { [idKey]: messageId } } } });
      send({ method: 'session/update', params: { sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: params.prompt[0] } } });
      if (primary == null) { primary = id; return; }
      steers.push(id);
      if (text !== 'last') return;
      const result = { stopReason: 'end_turn', usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 } };
      for (const steer of steers) send({ id: steer, result });
      send({ id: primary, result });
    } else send({ id, result: {} });
  });
`;

it.each([true, false])('negotiates Devin mid-turn prompts (advertised: %s)', async (advertised) => {
  const directory = process.cwd();
  const backend = createDevinBackend({
    cwd: directory,
    launch: { command: process.execPath, args: ['-e', peer, advertised ? 'yes' : 'no'] },
  });
  let state: AgentState = { requests: {}, completedRequests: {} };
  const session = {
    ...createBasicSessionClient(),
    updateAgentState(update: (current: AgentState) => AgentState) { state = update(state); },
  };
  const runtime = createTestAcpRuntime({
    provider: 'devin', directory, session, messageBuffer: new MessageBuffer(), mcpServers: {},
    permissionHandler: createApprovedPermissionHandler(), onThinkingChange: () => {},
    ensureBackend: async () => backend,
  });
  let output = '';
  let usage = 0;
  let completions = 0;
  backend.onMessage((message) => {
    if (message.type === 'model-output') output += message.textDelta ?? '';
    if (message.type === 'token-count' && message.source === 'acp-prompt-usage') usage++;
    if (message.type === 'status' && message.turnFinished) completions++;
  });
  try {
    expect(runtime.supportsInFlightSteer()).toBe(false);
    runtime.beginTurn();
    await runtime.startOrLoad({});
    expect(runtime.supportsInFlightSteer()).toBe(advertised);
    expect(state.capabilities?.inFlightSteerAvailable).toBe(false);
    if (!advertised) {
      await expect(runtime.steerPrompt('second')).rejects.toThrow(/does not support/);
      return;
    }
    await expect(runtime.steerPrompt('early')).rejects.toThrow(/no longer current/);
    const turn = runtime.sendPrompt('first');
    await vi.waitFor(() => expect(output).toContain('first'), { timeout: 5000 });
    expect(state.capabilities?.inFlightSteerAvailable).toBe(true);
    const unconfirmed = vi.fn();
    const accepted = vi.fn();
    await runtime.steerPrompt('reject', {
      onProviderPromptUnconfirmed: unconfirmed,
      onProviderPromptAccepted: accepted,
    });
    await vi.waitFor(() => expect(unconfirmed).toHaveBeenCalledOnce());
    expect(accepted).not.toHaveBeenCalled();
    expect(state.capabilities?.inFlightSteerAvailable).toBe(false);
    expect(completions).toBe(0);
    // The receipt settles delivery while the turn is still running.
    const secondAccepted = vi.fn();
    await runtime.steerPrompt('second', { onProviderPromptAccepted: secondAccepted });
    await vi.waitFor(() => expect(secondAccepted).toHaveBeenCalledOnce());
    expect(completions).toBe(0);
    // A receipt for a different message proves nothing, so this one waits for the turn result.
    const unmatchedAccepted = vi.fn();
    await runtime.steerPrompt('unmatched', { onProviderPromptAccepted: unmatchedAccepted });
    await vi.waitFor(() => expect(output).toContain('unmatched'));
    expect(unmatchedAccepted).not.toHaveBeenCalled();
    await runtime.steerPrompt('last');
    await turn;
    await runtime.flushTurn();
    expect(unmatchedAccepted).toHaveBeenCalledOnce();
    expect(secondAccepted).toHaveBeenCalledOnce();
    expect(output).toBe('firstsecondunmatchedlast');
    expect(completions).toBe(1);
    expect(usage).toBe(1);
    expect(state.capabilities?.inFlightSteerAvailable).toBe(false);
    await expect(runtime.steerPrompt('late')).rejects.toThrow(/no longer current/);
  } finally {
    await runtime.reset();
  }
  expect(runtime.supportsInFlightSteer()).toBe(false);
}, 15_000);
