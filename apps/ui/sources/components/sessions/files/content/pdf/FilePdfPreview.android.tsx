import * as React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { WebView } from 'react-native-webview';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { RoundButton } from '@/components/ui/buttons/RoundButton';
import { Text } from '@/components/ui/text/Text';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { PdfPreviewError, PdfPreviewLoading } from './PdfPreviewStatus';
import type { FilePdfPreviewProps } from './pdfPreviewProps';
import { PDF_WEBVIEW_BUNDLE_JS } from './pdfWebViewBundle.generated';
import { buildPdfWebViewHtml } from './pdfWebViewHtml';
import { parsePdfWebViewMessage } from './pdfWebViewMessages';
import { useSessionPdfData } from './useSessionPdfData';

/** Android: WebView has no PDF viewer, so pages are drawn by the bundled PDF.js. */
export function FilePdfPreview(props: FilePdfPreviewProps) {
    const { state, retry } = useSessionPdfData({ ...props, enabled: props.isActive });
    const { height } = useWindowDimensions();

    if (!props.isActive) return null;
    return (
        <View style={[styles.container, { height: Math.max(320, height * 0.7) }]}>
            {state.status === 'loaded' ? (
                <PdfDocument key={`${props.filePath}:${props.revision ?? ''}`} filePath={props.filePath} chunks={state.chunks} onRetry={retry} />
            ) : state.status === 'error' ? (
                <PdfPreviewError error={state.error} onRetry={retry} />
            ) : (
                <PdfPreviewLoading filePath={props.filePath} />
            )}
        </View>
    );
}

function PdfDocument(props: Readonly<{ filePath: string; chunks: readonly string[]; onRetry: () => void }>) {
    const { theme } = useUnistyles();
    const webView = React.useRef<WebView>(null);
    const [position, setPosition] = React.useState<Readonly<{ page: number; pages: number }> | null>(null);
    const [failed, setFailed] = React.useState(false);
    const background = theme.colors.surface.inset;
    const source = React.useMemo(
        () => ({ html: buildPdfWebViewHtml({ bundle: PDF_WEBVIEW_BUNDLE_JS, background }) }),
        [background],
    );
    const run = (script: string) => webView.current?.injectJavaScript(`${script};true;`);

    if (failed) return <PdfPreviewError error={t('files.fileReadFailed')} onRetry={props.onRetry} />;
    return (
        <>
            <View style={styles.toolbar}>
                <RoundButton testID="file-pdf-zoom-out" size="small" title="−" accessibilityLabel={t('files.pdfZoomOut')} onPress={() => run('window.HAPPIER_PDF.zoom(-1)')} />
                <Text testID="file-pdf-page" style={styles.page}>{position ? `${position.page} / ${position.pages}` : ''}</Text>
                <RoundButton testID="file-pdf-zoom-in" size="small" title="+" accessibilityLabel={t('files.pdfZoomIn')} onPress={() => run('window.HAPPIER_PDF.zoom(1)')} />
            </View>
            <View style={styles.document}>
                <WebView
                    ref={webView}
                    testID="file-pdf-webview"
                    source={source}
                    style={styles.webView}
                    originWhitelist={['*']}
                    // The page is inline HTML: refuse every navigation away from it.
                    onShouldStartLoadWithRequest={(request) => request.url === 'about:blank' || request.url.startsWith('data:')}
                    nestedScrollEnabled
                    setBuiltInZoomControls
                    setDisplayZoomControls={false}
                    javaScriptCanOpenWindowsAutomatically={false}
                    setSupportMultipleWindows={false}
                    mixedContentMode="never"
                    allowFileAccess={false}
                    allowUniversalAccessFromFileURLs={false}
                    cacheEnabled={false}
                    incognito
                    domStorageEnabled={false}
                    sharedCookiesEnabled={false}
                    thirdPartyCookiesEnabled={false}
                    onMessage={(event) => {
                        const message = parsePdfWebViewMessage(event.nativeEvent.data);
                        if (message?.type === 'ready') {
                            for (const chunk of props.chunks) run(`window.HAPPIER_PDF.append(${JSON.stringify(chunk)})`);
                            run('window.HAPPIER_PDF.open()');
                        } else if (message?.type === 'page') {
                            setPosition({ page: message.page, pages: message.pages });
                        } else if (message?.type === 'error') {
                            setFailed(true);
                        }
                    }}
                />
                {position ? null : <PdfPreviewLoading filePath={props.filePath} />}
            </View>
        </>
    );
}

const styles = StyleSheet.create((theme) => ({
    container: {
        width: '100%', marginBottom: 14, borderRadius: 12, overflow: 'hidden', borderWidth: 1,
        borderColor: theme.colors.border.default,
        backgroundColor: theme.colors.surface.inset,
    },
    toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 8 },
    page: { minWidth: 72, textAlign: 'center', color: theme.colors.text.secondary, ...Typography.default() },
    document: { flex: 1 },
    webView: { flex: 1, backgroundColor: theme.colors.surface.inset },
}));
