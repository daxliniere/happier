import { createCodexAppServerStreamEventBridge } from '../streamEventBridge';
import type { CodexRolloutAction } from '../../localControl/rolloutMapper';
import { codexNativeProjectionError } from '../../utils/codexNativeProjectionError';

/** The native history API returns the same completed items as live app-server notifications. */
export function projectCodexNativeHistoryItem(item: Readonly<Record<string, unknown>>): CodexRolloutAction[] {
  // Historical function outputs have their own ID and no separate call ID in the native schema.
  if (item.type === 'functionCallOutput' && typeof item.id === 'string' && typeof item.name === 'string'
    && (typeof item.output === 'string' || Array.isArray(item.output))) {
    return [
      { type: 'tool-call', callId: item.id, name: item.name, input: {} },
      { type: 'tool-result', callId: item.id, output: item.output },
    ];
  }
  const bridge = createCodexAppServerStreamEventBridge();
  const updates = bridge.onNotification({
    method: item.type === 'userMessage' ? 'item/started' : 'item/completed', params: { item },
  });
  const actions: CodexRolloutAction[] = [];
  for (const update of updates) {
    switch (update.type) {
      case 'provider-user-text': actions.push({ type: 'user-text', text: update.text, ...(update.clientId ? { clientId: update.clientId } : {}), ...(update.nativeContent ? { nativeContent: update.nativeContent } : {}) }); break;
      case 'assistant-text-final':
      case 'async-user-input-request': actions.push({ type: 'assistant-text', text: update.text }); break;
      case 'tool-call': actions.push({ type: 'tool-call', callId: update.callId, name: update.name, input: update.input }); break;
      case 'tool-result': actions.push({ type: 'tool-result', callId: update.callId, output: update.output }); break;
      case 'session-media': {
        // The image result is part of the recorded item. Paging history must not open a path supplied by a rollout.
        const { id, type, revisedPrompt, ...output } = item;
        actions.push({ type: 'tool-call', callId: update.itemId, name: String(type), input: { revisedPrompt } },
          { type: 'tool-result', callId: update.itemId, output });
        break;
      }
      case 'context-compaction': actions.push({ type: 'context-compaction', phase: 'completed', lifecycleId: `codex:context-compaction:${update.itemId}`, source: 'provider-event', providerEventId: update.itemId }); break;
      case 'reasoning-final': actions.push({ type: 'thinking', text: update.text }); break;
      default: throw codexNativeProjectionError('transcript item', item.type);
    }
  }
  const emptyAssistant = item.type === 'agentMessage' && item.text === ''
    && item.content == null && item.questions == null && item.moderation == null && item.memoryCitation == null;
  if (updates.length === 0 && !emptyAssistant && !['reasoning', 'hookPrompt'].includes(String(item.type))) {
    throw codexNativeProjectionError('transcript item', item.type);
  }
  return actions;
}
