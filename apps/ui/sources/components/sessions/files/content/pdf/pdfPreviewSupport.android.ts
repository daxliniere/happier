/** Android WebView has no PDF viewer, so the app ships PDF.js for it. */
export function canPreviewPdf(): boolean {
    return true;
}
