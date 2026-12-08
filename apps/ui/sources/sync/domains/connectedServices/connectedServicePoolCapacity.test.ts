import { describe, expect, it } from 'vitest';

import { resolveConnectedServicePoolCapacity } from './connectedServicePoolCapacity';

describe('resolveConnectedServicePoolCapacity', () => {
    it('counts a member with a sliver left as usable, not spent', () => {
        const pool = resolveConnectedServicePoolCapacity([
            { remainingPct: 0.4, windows: [{ id: 'session', remainingPct: 0.4 }, { id: 'weekly', remainingPct: 100 }] },
            { remainingPct: 100, windows: [{ id: 'session', remainingPct: 100 }, { id: 'weekly', remainingPct: 100 }] },
        ]);
        expect(pool.windows.find((window) => window.id === 'weekly')?.remainingPct).toBe(100);
    });
});
