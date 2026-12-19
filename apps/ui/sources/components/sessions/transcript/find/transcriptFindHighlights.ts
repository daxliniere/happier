import { lightTextColors } from '@/theme/tokens/surfaceAndTextColors';

import type { WebDomScrollObservation } from '../viewport/driver/webDomObservation';
import type { WebTranscriptScrollMetrics } from '../webTranscriptScrollMetrics';
import { transcriptFindPattern } from './transcriptFindMatches';

export type FindViewport = Readonly<{
    resolveWebScrollMetrics: () => WebTranscriptScrollMetrics | null;
    webDomObservation: WebDomScrollObservation;
}>;

const ROW = '[data-find-route]';
const EXCLUDE = 'button, [role="button"], [hidden], [aria-hidden="true"], script, style';

// Keep Markdown, links, syntax colours and text selection intact. One match can span
// several sibling text nodes, e.g. a bold word inside a phrase.
export function findRowRanges(row: HTMLElement, query: string): Range[] {
    if (!query) return [];
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    const runs: { node: Node; start: number; end: number }[] = [];
    let text = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!node.nodeValue || !parent || parent.closest(ROW) !== row) continue;
        const excluded = parent.closest(EXCLUDE);
        if (excluded && row.contains(excluded)) continue;
        const start = text.length;
        text += node.nodeValue;
        runs.push({ node, start, end: text.length });
    }
    const ranges: Range[] = [];
    let cursor = 0;
    for (const hit of text.matchAll(transcriptFindPattern(query))) {
        const end = hit.index + hit[0].length;
        while (runs[cursor].end <= hit.index) cursor++;
        const range = document.createRange();
        range.setStart(runs[cursor].node, hit.index - runs[cursor].start);
        while (runs[cursor].end < end) cursor++;
        range.setEnd(runs[cursor].node, end - runs[cursor].start);
        ranges.push(range);
    }
    return ranges;
}

export function canPaintFindRanges(): boolean {
    return typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight !== 'undefined';
}

let nextScope = 0;

export function attachFindHighlights(
    viewport: FindViewport,
    query: string,
    colors: { yellow: string; orange: string },
    onMissingRange?: (missing: boolean) => void,
) {
    const root = viewport.resolveWebScrollMetrics()?.element;
    if (!root || !canPaintFindRanges()) return null;
    const name = `transcript-find-${++nextScope}`;
    const style = document.createElement('style');
    style.textContent = `::highlight(${name}) { color: ${lightTextColors.primary}; background-color: ${colors.yellow}; }
        ::highlight(${name}-active) { color: ${lightTextColors.primary}; background-color: ${colors.orange}; }`;
    document.head.appendChild(style);
    const normal = new Highlight();
    const active = new Highlight();
    CSS.highlights.set(name, normal);
    CSS.highlights.set(`${name}-active`, active);
    let counts: ReadonlyMap<string, number> = new Map();
    let route = '';
    let occurrence = 0;
    let reveal = false;
    let frame: number | null = null;
    const cache = new WeakMap<HTMLElement, { route: string; ranges: Range[] }>();

    function paint() {
        frame = null;
        if (!root) return;
        normal.clear();
        active.clear();
        for (const row of root.querySelectorAll<HTMLElement>(ROW)) {
            const id = row.dataset.findRoute ?? '';
            const count = counts.get(id);
            if (!count) continue;
            let entry = cache.get(row);
            if (entry?.route !== id) {
                entry = { route: id, ranges: findRowRanges(row, query) };
                cache.set(row, entry);
            }
            entry.ranges.forEach((range, index) => {
                if (index >= count) return;
                if (id !== route || index !== occurrence) {
                    normal.add(range);
                    return;
                }
                active.add(range);
                if (!reveal) return;
                const rect = range.getBoundingClientRect();
                if (!rect.height) return;
                reveal = false;
                // Long code lines have their own horizontal scroller inside the transcript.
                for (let parent = range.startContainer.parentElement; parent && parent !== root; parent = parent.parentElement) {
                    if (parent.scrollWidth <= parent.clientWidth || !/^(auto|scroll)$/.test(getComputedStyle(parent).overflowX)) continue;
                    const box = parent.getBoundingClientRect();
                    if (rect.left < box.left || rect.right > box.right) parent.scrollLeft += rect.left - box.left;
                    break;
                }
                const bounds = root.getBoundingClientRect();
                const delta = rect.top + rect.height / 2 - bounds.top - root.clientHeight / 2;
                viewport.webDomObservation.recordProgrammaticScrollTopWrite({
                    element: root, targetScrollTop: root.scrollTop + delta,
                });
            });
        }
        onMissingRange?.(active.size === 0);
    }
    function schedule() {
        if (frame === null) frame = requestAnimationFrame(paint);
    }
    // Recycled rows and streaming Markdown can replace text without changing the query.
    const observer = new MutationObserver(records => {
        for (const { target } of records) {
            const row = (target instanceof Element ? target : target.parentElement)?.closest<HTMLElement>(ROW);
            if (row) cache.delete(row);
        }
        schedule();
    });
    observer.observe(root, { childList: true, characterData: true, subtree: true, attributeFilter: ['data-find-route'] });
    return {
        update(nextCounts: ReadonlyMap<string, number>, id: string, index: number) {
            counts = nextCounts;
            if (route !== id || occurrence !== index) reveal = false;
            route = id;
            occurrence = index;
            schedule();
        },
        reveal() {
            reveal = true;
            schedule();
        },
        dispose() {
            observer.disconnect();
            if (frame !== null) cancelAnimationFrame(frame);
            CSS.highlights.delete(name);
            CSS.highlights.delete(`${name}-active`);
            style.remove();
        },
    };
}
