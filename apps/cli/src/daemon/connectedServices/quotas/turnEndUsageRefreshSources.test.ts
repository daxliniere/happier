import { describe, expect, it } from 'vitest';

import { createTurnEndUsageRefreshSources } from './turnEndUsageRefreshSources';

const bindings = [
  { serviceId: 'claude-subscription', profileId: 'work', groupId: null, generation: null },
  { serviceId: 'openai-codex', profileId: 'member', groupId: 'pool', generation: 3 },
] as const;

const MINUTE = 60_000;

function createSubject() {
  let nowMs = 1_000_000;
  const read = createTurnEndUsageRefreshSources({ minIntervalMs: 5 * MINUTE, now: () => nowMs });
  return { read, advance: (ms: number) => { nowMs += ms; } };
}

describe('createTurnEndUsageRefreshSources', () => {
  it('re-checks every account the session ran on when a turn ends, however it ended', () => {
    const expected = [
      { serviceId: 'claude-subscription', profileId: 'work', bindingKind: 'profile' },
      { serviceId: 'openai-codex', profileId: 'member', bindingKind: 'group_member', groupId: 'pool', groupGeneration: 3 },
    ];
    expect(createSubject().read({ event: 'assistant_message_end', bindings })).toEqual(expected);
    expect(createSubject().read({ event: 'turn_cancelled', bindings })).toEqual(expected);
  });

  it('re-checks a pool member as its own account when the pool generation is unknown', () => {
    expect(createSubject().read({ event: 'assistant_message_end',
      bindings: [{ serviceId: 'claude-subscription', profileId: 'member', groupId: 'pool', generation: null }] }))
      .toEqual([{ serviceId: 'claude-subscription', profileId: 'member', bindingKind: 'profile' }]);
  });

  it('leaves a starting turn alone', () => {
    const { read } = createSubject();
    expect(read({ event: 'prompt_or_steer', bindings })).toEqual([]);
    expect(read({ event: 'task_started', bindings })).toEqual([]);
  });

  it('re-checks an account at most once every five minutes, whichever session ends a turn on it', () => {
    const { read, advance } = createSubject();
    expect(read({ event: 'assistant_message_end', bindings: [bindings[0]] })).toHaveLength(1);

    advance(5 * MINUTE - 1);
    expect(read({ event: 'assistant_message_end', bindings })).toEqual([
      { serviceId: 'openai-codex', profileId: 'member', bindingKind: 'group_member', groupId: 'pool', groupGeneration: 3 },
    ]);

    advance(1);
    expect(read({ event: 'turn_cancelled', bindings: [bindings[0]] })).toEqual([
      { serviceId: 'claude-subscription', profileId: 'work', bindingKind: 'profile' },
    ]);
  });
});
