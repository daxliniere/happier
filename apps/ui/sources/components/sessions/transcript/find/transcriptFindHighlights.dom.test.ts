// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createWebDomScrollObservation } from '../viewport/driver/webDomObservation';
import { attachFindHighlights, findRowRanges } from './transcriptFindHighlights';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('transcript Find ranges', () => {
    it('maps hits across inline formatting without altering the rendered message or counting nested rows', () => {
        const row = document.createElement('div');
        row.dataset.findRoute = 'a';
        row.innerHTML = '<button>go now</button>Go <b>now</b><div data-find-route="b">go now</div><code>go now</code>';
        const before = row.innerHTML;
        const ranges = findRowRanges(row, 'go now');
        expect(ranges.map(range => range.toString())).toEqual(['Go now', 'go now']);
        expect(ranges[1].startContainer).toBe(row.querySelector('code')?.firstChild);
        expect(row.innerHTML).toBe(before);
    });

    it('reveals the selected occurrence once, repaints recycled rows and releases only its own highlights', async () => {
        const registry = new Map<string, Set<Range>>([['other', new Set()]]);
        vi.stubGlobal('CSS', { highlights: registry });
        vi.stubGlobal('Highlight', Set);
        const root = document.createElement('div');
        root.innerHTML = '<div data-find-route="a">hit HIT</div>';
        const observer = createWebDomScrollObservation();
        const write = vi.spyOn(observer, 'recordProgrammaticScrollTopWrite');
        const rect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect');
        Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
            configurable: true,
            value(this: Range) { return new DOMRect(0, this.startOffset * 100, 30, 20); },
        });
        const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
        const controller = attachFindHighlights({
            resolveWebScrollMetrics: () => ({ element: root, scrollTop: 0, scrollHeight: 800, clientHeight: 0 }),
            webDomObservation: observer,
        }, 'hit', { yellow: 'yellow', orange: 'orange' });
        try {
            expect(controller).not.toBeNull();
            controller?.update(new Map([['a', 2]]), 'a', 1);
            controller?.reveal();
            await nextFrame();
            const [, normal, active] = Array.from(registry.values());
            expect(Array.from(normal, String)).toEqual(['hit']);
            expect(Array.from(active, String)).toEqual(['HIT']);
            expect(write).toHaveBeenCalledWith({ element: root, targetScrollTop: 410 });
            root.firstElementChild?.setAttribute('data-find-route', 'b');
            await Promise.resolve();
            await nextFrame();
            expect(active.size + normal.size).toBe(0);
            root.innerHTML = '<div data-find-route="a">HIT hit</div>';
            await Promise.resolve();
            await nextFrame();
            expect(Array.from(active, String)).toEqual(['hit']);
            expect(write).toHaveBeenCalledTimes(1);
        } finally {
            controller?.dispose();
            if (rect) Object.defineProperty(Range.prototype, 'getBoundingClientRect', rect);
            else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
        }
        expect(Array.from(registry.keys())).toEqual(['other']);
    });
});
