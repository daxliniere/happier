import * as React from 'react';
import { encodeBase64 } from '@/encryption/base64';
import { createSessionFilePreviewSource, SESSION_FILE_PREVIEW_SIZE_LIMIT_ERROR } from '@/sync/domains/sessionFilePreviews/createSessionFilePreviewSource';
import { t } from '@/text';

/** The whole document is held in memory twice (app and WebView), so phones get a ceiling. */
export const PDF_PREVIEW_MAX_BYTES = 25 * 1024 * 1024;
/** Size of each piece handed to the WebView; one huge injected script can stall or be dropped. */
const PDF_BRIDGE_CHUNK_BYTES = 384 * 1024;

type PdfDataState =
    | Readonly<{ status: 'loading'; chunks: null; error: null }>
    | Readonly<{ status: 'loaded'; chunks: readonly string[]; error: null }>
    | Readonly<{ status: 'error'; chunks: null; error: string }>;

const LOADING: PdfDataState = { status: 'loading', chunks: null, error: null };

export function useSessionPdfData(input: Readonly<{
    sessionId: string;
    filePath: string;
    enabled: boolean;
    revision?: string | null;
}>) {
    const { sessionId, filePath, enabled, revision } = input;
    const [attempt, retry] = React.useReducer((value: number) => value + 1, 0);
    const [state, setState] = React.useState<PdfDataState>(LOADING);

    React.useEffect(() => {
        setState(LOADING);
        if (!enabled) return;
        const controller = new AbortController();
        const received: Uint8Array[] = [];
        const chunks: string[] = [];
        void (async () => {
            try {
                // Kept in memory: nothing is written to the device's cache.
                const result = await createSessionFilePreviewSource({
                    sessionId, filePath, mimeType: 'application/pdf',
                    maxBytes: PDF_PREVIEW_MAX_BYTES, signal: controller.signal,
                    createDestination: () => ({
                        ok: true,
                        destination: {
                            writeBytes: async (bytes) => { received.push(new Uint8Array(bytes)); },
                            close: async () => {},
                            cleanup: async () => { received.length = 0; },
                            buildSource: async (download) => ({
                                uri: '', sizeBytes: download.sizeBytes, cacheSizeBytes: 0, svgXml: null, cleanup: () => {},
                            }),
                        },
                    }),
                });
                if (controller.signal.aborted) return;
                if (!result.ok) {
                    const tooLarge = result.error === SESSION_FILE_PREVIEW_SIZE_LIMIT_ERROR;
                    setState({ status: 'error', chunks: null, error: tooLarge ? t('files.fileTooLargeToPreview') : result.error || t('files.fileReadFailed') });
                    return;
                }
                for (const bytes of received) {
                    for (let offset = 0; offset < bytes.byteLength; offset += PDF_BRIDGE_CHUNK_BYTES) {
                        chunks.push(encodeBase64(bytes.subarray(offset, offset + PDF_BRIDGE_CHUNK_BYTES), 'base64'));
                    }
                }
                received.length = 0;
                setState({ status: 'loaded', chunks, error: null });
            } catch (error) {
                if (controller.signal.aborted) return;
                setState({ status: 'error', chunks: null, error: error instanceof Error ? error.message : t('files.fileReadFailed') });
            }
        })();
        return () => controller.abort();
    }, [sessionId, filePath, enabled, revision, attempt]);

    return { state, retry };
}
