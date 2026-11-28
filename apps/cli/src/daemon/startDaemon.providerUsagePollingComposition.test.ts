import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

describe('startDaemon provider usage polling composition', () => {
  it('polls provider usage when tracked sessions become ready and on quota ticks', async () => {
    const source = await readFile(new URL('./startDaemon.ts', import.meta.url), 'utf8');

    expect(source).toContain('const refreshProviderUsageForCurrentSessions =');
    const readyStart = source.indexOf('onTrackedSessionReady: async (tracked) => {');
    expect(readyStart).toBeGreaterThanOrEqual(0);
    const readyEnd = source.indexOf('onTrackedSessionReported: async (tracked) => {', readyStart);
    expect(source.slice(readyStart, readyEnd)).toContain('refreshProviderUsageForCurrentSessions();');

    const startLoopStart = source.indexOf('startLoop: (coordinator) => {');
    expect(startLoopStart).toBeGreaterThanOrEqual(0);
    const startLoopEnd = source.indexOf('onActivationError:', startLoopStart);
    const startLoopComposition = source.slice(startLoopStart, startLoopEnd);
    expect(startLoopComposition).toContain('tickOnce: async () => {');
    expect(startLoopComposition).toContain('await coordinator.tickOnce();');
    expect(startLoopComposition).toContain('refreshProviderUsageForCurrentSessions();');
  });
});
