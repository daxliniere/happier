import { describe, expect, it } from 'vitest';

import { resolveNextUserMessageSourceIndex } from './nextUserMessageTarget';

const anchor = (id: string, kind: 'user-turn' | 'pinned-assistant', sourceIndex: number) => ({
    id,
    kind,
    sourceIndex,
});

describe('resolveNextUserMessageSourceIndex', () => {
    it('returns the nearest user turn strictly above the first visible row', () => {
        const anchors = [anchor('u1', 'user-turn', 0), anchor('u2', 'user-turn', 4), anchor('u3', 'user-turn', 9)];
        expect(resolveNextUserMessageSourceIndex({ anchors, firstVisibleSourceIndex: 6 })).toBe(4);
    });

    it('skips a user turn that is the first visible row, so the jump goes to the one before it', () => {
        const anchors = [anchor('u1', 'user-turn', 0), anchor('u2', 'user-turn', 4)];
        expect(resolveNextUserMessageSourceIndex({ anchors, firstVisibleSourceIndex: 4 })).toBe(0);
    });

    it('returns null when no loaded user turn sits above the viewport', () => {
        const anchors = [anchor('u1', 'user-turn', 3)];
        expect(resolveNextUserMessageSourceIndex({ anchors, firstVisibleSourceIndex: 3 })).toBeNull();
    });

    it('ignores anchors that are not user turns', () => {
        const anchors = [anchor('u1', 'user-turn', 1), anchor('a1', 'pinned-assistant', 5)];
        expect(resolveNextUserMessageSourceIndex({ anchors, firstVisibleSourceIndex: 8 })).toBe(1);
    });

    it('returns null for an empty anchor list', () => {
        expect(resolveNextUserMessageSourceIndex({ anchors: [], firstVisibleSourceIndex: 10 })).toBeNull();
    });
});
