import { existsSync, readFileSync } from 'node:fs';

type Launch = Readonly<{ command: string; args: readonly string[] }>;

type CpuHost = Readonly<{
  platform: NodeJS.Platform;
  readText: (path: string) => string;
  exists: (path: string) => boolean;
}>;

const realHost: CpuHost = {
  platform: process.platform,
  readText: (path) => readFileSync(path, 'utf8'),
  exists: existsSync,
};

function parseCpuList(list: string): number[] {
  return list.trim().split(',').flatMap((part) => {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!match) return [];
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index);
  });
}

/**
 * agy-acp-server 1.3.0 sizes its per-CPU tables by the NUMBER of online CPUs but indexes them by CPU
 * ID, and dies with SIGILL on any ID beyond that count. Containers with a sparse cpuset (for example
 * LXC with online CPUs `1,3,5-7,9-11`) hit this, so keep the server on the IDs that fit.
 */
export function confineAgyAcpLaunchCpus(launch: Launch, host: CpuHost = realHost): Launch {
  if (host.platform !== 'linux') return launch;
  let online: number[];
  let allowed: number[];
  try {
    online = parseCpuList(host.readText('/sys/devices/system/cpu/online'));
    allowed = parseCpuList(/^Cpus_allowed_list:\s*(.+)$/m.exec(host.readText('/proc/self/status'))?.[1] ?? '');
  } catch {
    return launch;
  }
  const usable = allowed.filter((id) => id < online.length);
  if (usable.length === 0 || usable.length === allowed.length) return launch;
  const taskset = ['/usr/bin/taskset', '/bin/taskset'].find((path) => host.exists(path));
  if (!taskset) return launch;
  return { command: taskset, args: ['--cpu-list', usable.join(','), launch.command, ...launch.args] };
}
