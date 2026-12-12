import { expect, it } from 'vitest';

import { parseMarkdownSpans } from './parseMarkdownSpans';

it('captures a double-backtick code span containing a single backtick in full', () => {
    expect(parseMarkdownSpans('Run ``a ` b`` now', false)).toEqual([
        { text: 'Run ', url: null, styles: [] },
        { text: 'a ` b', url: null, styles: ['code'] },
        { text: ' now', url: null, styles: [] },
    ]);
});

it('captures a triple-backtick code span containing shorter runs in full', () => {
    expect(parseMarkdownSpans('```a `` ` b``` rest', false)).toEqual([
        { text: 'a `` ` b', url: null, styles: ['code'] },
        { text: ' rest', url: null, styles: [] },
    ]);
});

it('leaves an unmatched multi-backtick run to the single-backtick pairing', () => {
    // `` has no same-length close, so the fork's existing single-backtick pairing applies unchanged.
    expect(parseMarkdownSpans('a ``x` b', false)).toEqual([
        { text: 'a ', url: null, styles: [] },
        { text: '', url: null, styles: ['code'] },
        { text: 'x', url: null, styles: [] },
        { text: ' b', url: null, styles: ['code'] },
    ]);
});

it('keeps single-backtick code spans unchanged', () => {
    expect(parseMarkdownSpans('a `x` b', false)).toEqual([
        { text: 'a ', url: null, styles: [] },
        { text: 'x', url: null, styles: ['code'] },
        { text: ' b', url: null, styles: [] },
    ]);
});

it('parses adjacent single and multi backtick spans independently', () => {
    expect(parseMarkdownSpans('`a` and ``b ` c``', false)).toEqual([
        { text: 'a', url: null, styles: ['code'] },
        { text: ' and ', url: null, styles: [] },
        { text: 'b ` c', url: null, styles: ['code'] },
    ]);
});

it('does not treat a longer closing run as a match', () => {
    // Neither the double nor the triple run has a same-length close, so the single-backtick pairing applies.
    expect(parseMarkdownSpans('``a```', false)).toEqual([
        { text: '', url: null, styles: ['code'] },
        { text: 'a', url: null, styles: [] },
        { text: '', url: null, styles: ['code'] },
        { text: '', url: null, styles: ['code'] },
    ]);
});

it('preserves emphasis spanning across a multi-backtick code span', () => {
    expect(parseMarkdownSpans('**before ``x`` after**', false)).toEqual([
        { text: 'before ``x`` after', url: null, styles: ['bold'] },
    ]);
});

it('keeps multi-backtick sequences inside an explicit link label as part of the link', () => {
    expect(parseMarkdownSpans('[``x``](https://example.com)', false)).toEqual([
        { text: '``x``', url: 'https://example.com', styles: [] },
    ]);
});
