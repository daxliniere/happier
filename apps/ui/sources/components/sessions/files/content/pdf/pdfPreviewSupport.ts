import { Platform } from 'react-native';

/**
 * Whether this runtime can show a PDF inline with its own viewer. Only web and desktop qualify:
 * `navigator.pdfViewerEnabled` is false where the engine has no viewer (mobile browsers, some
 * desktop WebViews), and those keep the plain binary-file state. Android uses PDF.js instead.
 */
export function canPreviewPdf(): boolean {
    if (Platform.OS !== 'web') return false;
    return typeof navigator === 'undefined' || navigator.pdfViewerEnabled !== false;
}
