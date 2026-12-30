import { describe, expect, it } from 'vitest';
import { buildPdfWebViewHtml } from './pdfWebViewHtml';
import { parsePdfWebViewMessage } from './pdfWebViewMessages';

describe('Android PDF WebView document', () => {
    it('cannot be broken out of by the bundled script and allows no network access', () => {
        const html = buildPdfWebViewHtml({ bundle: 'const a = "</script><img>";', background: '#000' });
        expect(html.match(/<\/script>/g)).toHaveLength(1);
        expect(html).toContain("connect-src 'none'");
    });

    it('accepts only well-formed messages from the page', () => {
        expect(parsePdfWebViewMessage('{"type":"page","page":2,"pages":9}')).toEqual({ type: 'page', page: 2, pages: 9 });
        expect(parsePdfWebViewMessage('{"type":"page","page":"2","pages":9}')).toBeNull();
        expect(parsePdfWebViewMessage('not json')).toBeNull();
    });
});
