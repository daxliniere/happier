import { describe, expect, it } from 'vitest';

import { confineAgyAcpLaunchCpus } from './confineAgyAcpLaunchCpus';

const launch = { command: '/managed/agy_acp_server.par', args: ['--uid='] };

function host(online: string, allowed = online, platform: NodeJS.Platform = 'linux') {
  return {
    platform,
    readText: (path: string) => path === '/proc/self/status' ? `Name:\tx\nCpus_allowed_list:\t${allowed}\n` : `${online}\n`,
    exists: () => true,
  };
}

describe('confineAgyAcpLaunchCpus', () => {
  it('keeps the server off CPU IDs that exceed the online CPU count', () => {
    expect(confineAgyAcpLaunchCpus(launch, host('1,3,5-7,9-11'))).toEqual({
      command: '/usr/bin/taskset',
      args: ['--cpu-list', '1,3,5,6,7', '/managed/agy_acp_server.par', '--uid='],
    });
  });

  it('leaves the launch alone when every allowed ID fits, nothing fits, or off Linux', () => {
    expect(confineAgyAcpLaunchCpus(launch, host('0-7'))).toBe(launch);
    expect(confineAgyAcpLaunchCpus(launch, host('0-7', '2-3'))).toBe(launch);
    expect(confineAgyAcpLaunchCpus(launch, host('8-11'))).toBe(launch);
    expect(confineAgyAcpLaunchCpus(launch, host('1,9', '1,9', 'darwin'))).toBe(launch);
  });

  it('leaves the launch alone without taskset', () => {
    expect(confineAgyAcpLaunchCpus(launch, { ...host('1,3,5-7,9-11'), exists: () => false })).toBe(launch);
  });
});
