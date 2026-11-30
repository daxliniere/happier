import { describe, expect, it, vi } from 'vitest';

import { dropConnectedBindingsToMissingProfiles } from './classifyMissingConnectedServiceProfile';

function api(profileIds: readonly string[] | Error) {
  return {
    listConnectedServiceProfiles: vi.fn(async () => {
      if (profileIds instanceof Error) throw profileIds;
      return { serviceId: 'claude-subscription' as const, profiles: profileIds.map((profileId) => ({ profileId, status: 'connected' as const })) };
    }),
  };
}

describe('dropConnectedBindingsToMissingProfiles', () => {
  it('replaces a profile binding whose profile is gone with native and reports it', async () => {
    const result = await dropConnectedBindingsToMissingProfiles({
      api: api(['Claude1', 'Claude2']),
      bindings: {
        v: 1,
        bindingsByServiceId: {
          'claude-subscription': { source: 'connected', selection: 'profile', profileId: 'Claude-2' },
        },
      },
    });

    expect(result.bindings.bindingsByServiceId['claude-subscription']).toEqual({ source: 'native' });
    expect(result.dropped).toEqual([{ serviceId: 'claude-subscription', profileId: 'Claude-2' }]);
  });

  it('leaves existing profile bindings, native bindings and pool bindings alone', async () => {
    const bindings = {
      v: 1 as const,
      bindingsByServiceId: {
        'claude-subscription': { source: 'connected' as const, selection: 'profile' as const, profileId: 'Claude2' },
        anthropic: { source: 'native' as const },
        'openai-codex': { source: 'connected' as const, selection: 'group' as const, groupId: 'pool' },
      },
    };

    const result = await dropConnectedBindingsToMissingProfiles({ api: api(['Claude2']), bindings });

    expect(result.bindings).toEqual(bindings);
    expect(result.dropped).toEqual([]);
  });
});
