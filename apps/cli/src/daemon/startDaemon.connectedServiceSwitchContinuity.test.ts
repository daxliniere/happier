import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import type { ConnectedServiceBindingsV1 } from '@happier-dev/protocol';

import { writeConnectedServiceStateSharingManifest } from '@/daemon/connectedServices/stateSharing/connectedServiceStateSharingManifest';

import {
  resolveSessionConnectedServiceSwitchContinuity,
} from './startDaemon';

const bindings: ConnectedServiceBindingsV1 = {
  v: 1,
  bindingsByServiceId: {
    'openai-codex': {
      source: 'connected',
      selection: 'group',
      profileId: 'codex1',
      groupId: 'happier',
    },
  },
};

describe('resolveSessionConnectedServiceSwitchContinuity', () => {
  it('preserves provider continuity diagnostics through the daemon adapter path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'happier-daemon-continuity-'));
    try {
      await writeConnectedServiceStateSharingManifest(root, {
        v: 1,
        requestedStateMode: 'shared',
        effectiveStateMode: 'shared',
        lastSyncAtMs: 1_000,
        configEntries: [],
        stateEntries: ['sessions/--tmp-project--'],
        sessionFileMappings: [],
        diagnostics: [],
      });

      await expect(resolveSessionConnectedServiceSwitchContinuity({
        sessionId: 'session-pi',
        agentId: 'pi',
        serviceId: 'openai-codex',
        previousBinding: {
          source: 'connected',
          selection: 'group',
          serviceId: 'openai-codex',
          profileId: 'codex1',
          groupId: 'happier',
        },
        nextBinding: {
          source: 'connected',
          selection: 'group',
          serviceId: 'openai-codex',
          profileId: 'codex1',
          groupId: 'happier',
        },
        fromBindingsRaw: bindings,
        toBindings: bindings,
        accountSettings: null,
        connectedServiceMaterializationIdentityV1: { v: 1, id: 'csm_pi_shared', createdAtMs: 1_000 },
        vendorResumeId: '019e7327-46cc-7dca-bb14-8473727db321',
        targetMaterializedRoot: root,
        targetMaterializedEnv: {
          PI_CODING_AGENT_DIR: join(root, 'pi-agent-dir'),
        },
        cwd: '/tmp/project',
        candidatePersistedSessionFile: join(root, 'native', 'missing-session.jsonl'),
      })).resolves.toMatchObject({
        mode: 'unsupported',
        errorCode: 'provider_session_state_unavailable_for_resume',
        diagnostics: {
          materializationIdentityId: 'csm_pi_shared',
          targetMaterializedRoot: root,
          vendorResumeId: '019e7327-46cc-7dca-bb14-8473727db321',
          cwd: '/tmp/project',
          candidatePersistedSessionFile: join(root, 'native', 'missing-session.jsonl'),
          requestedStateMode: 'shared',
          effectiveStateMode: 'shared',
          reachabilityMissReason: 'pi_session_file_not_found',
        },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each([
    ['agy', 'antigravity'],
    ['claude', 'claude-subscription'],
  ] as const)('lets an inactive CLI-default %s session with no conversation move to a connected account', async (agentId, serviceId) => {
    const input = {
      sessionId: 's', agentId, serviceId, previousBinding: null,
      nextBinding: { source: 'connected', selection: 'profile', serviceId, profileId: 'p', groupId: null },
      fromBindingsRaw: { v: 1, bindingsByServiceId: {} },
      toBindings: { v: 1, bindingsByServiceId: {} },
      accountSettings: null,
    } as const;
    await expect(resolveSessionConnectedServiceSwitchContinuity({ ...input, inactiveSession: true }))
      .resolves.toEqual({ mode: 'restart_rematerialize' });
    // A persisted conversation, or a runner that may not have published one yet, stays fail-closed.
    await expect(resolveSessionConnectedServiceSwitchContinuity({ ...input, inactiveSession: true, vendorResumeId: 'r' }))
      .resolves.toMatchObject({ mode: 'unsupported' });
    await expect(resolveSessionConnectedServiceSwitchContinuity(input)).resolves.toMatchObject({ mode: 'unsupported' });
  });

  it('lets an inactive session switch account when the conversation to return to is gone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'happier-daemon-continuity-'));
    try {
      await mkdir(join(root, 'claude-config', 'projects'), { recursive: true });
      await writeConnectedServiceStateSharingManifest(root, {
        v: 1, requestedStateMode: 'shared', effectiveStateMode: 'shared', lastSyncAtMs: 1_000,
        configEntries: [], stateEntries: ['projects'], sessionFileMappings: [], diagnostics: [],
      });
      const input = {
        sessionId: 's', agentId: 'claude', serviceId: 'claude-subscription', previousBinding: null,
        nextBinding: { source: 'connected', selection: 'profile', serviceId: 'claude-subscription', profileId: 'p', groupId: null },
        fromBindingsRaw: { v: 1, bindingsByServiceId: {} },
        toBindings: { v: 1, bindingsByServiceId: {} },
        accountSettings: {} as never,
        connectedServiceMaterializationIdentityV1: { v: 1, id: 'csm_gone', createdAtMs: 1_000 },
        vendorResumeId: 'deleted-conversation',
        targetMaterializedRoot: root,
        targetMaterializedEnv: { CLAUDE_CONFIG_DIR: join(root, 'claude-config') },
        cwd: '/tmp/project',
        inactiveSession: true,
      } as const;
      await expect(resolveSessionConnectedServiceSwitchContinuity({ ...input, isNativeReturnResume: async () => true }))
        .resolves.toEqual({ mode: 'restart_rematerialize' });
      // An ordinary resume identity, or a running session, stays fail-closed.
      await expect(resolveSessionConnectedServiceSwitchContinuity({ ...input, isNativeReturnResume: async () => false }))
        .resolves.toMatchObject({ mode: 'unsupported' });
      await expect(resolveSessionConnectedServiceSwitchContinuity({
        ...input, inactiveSession: false, isNativeReturnResume: async () => true,
      })).resolves.toMatchObject({ mode: 'unsupported' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
