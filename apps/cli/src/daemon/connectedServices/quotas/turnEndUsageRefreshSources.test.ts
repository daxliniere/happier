import { describe, expect, it } from 'vitest';

import { readTurnEndUsageRefreshSources } from './turnEndUsageRefreshSources';

const bindings = [
  { serviceId: 'claude-subscription', profileId: 'work', groupId: null, generation: null },
  { serviceId: 'openai-codex', profileId: 'member', groupId: 'pool', generation: 3 },
] as const;

describe('readTurnEndUsageRefreshSources', () => {
  it('re-checks every account the session ran on when a turn ends, however it ended', () => {
    const expected = [
      { serviceId: 'claude-subscription', profileId: 'work', bindingKind: 'profile' },
      { serviceId: 'openai-codex', profileId: 'member', bindingKind: 'group_member', groupId: 'pool', groupGeneration: 3 },
    ];
    expect(readTurnEndUsageRefreshSources({ event: 'assistant_message_end', bindings })).toEqual(expected);
    expect(readTurnEndUsageRefreshSources({ event: 'turn_cancelled', bindings })).toEqual(expected);
  });

  it('leaves a starting turn alone', () => {
    expect(readTurnEndUsageRefreshSources({ event: 'prompt_or_steer', bindings })).toEqual([]);
    expect(readTurnEndUsageRefreshSources({ event: 'task_started', bindings })).toEqual([]);
  });
});
