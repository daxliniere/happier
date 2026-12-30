export type PdfWebViewMessage =
    | Readonly<{ type: 'ready' }>
    | Readonly<{ type: 'page'; page: number; pages: number }>
    | Readonly<{ type: 'error' }>;

export function parsePdfWebViewMessage(raw: string): PdfWebViewMessage | null {
    try {
        const data = JSON.parse(raw) as { type?: unknown; page?: unknown; pages?: unknown };
        if (data?.type === 'ready' || data?.type === 'error') return { type: data.type };
        if (data?.type === 'page' && Number.isInteger(data.page) && Number.isInteger(data.pages)) {
            return { type: 'page', page: data.page as number, pages: data.pages as number };
        }
        return null;
    } catch {
        return null;
    }
}
