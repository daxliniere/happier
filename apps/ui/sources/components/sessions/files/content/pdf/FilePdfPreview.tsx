import * as React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { useSessionVideoPreview } from '../useSessionVideoPreview';
import { t } from '@/text';
import { PdfPreviewError, PdfPreviewLoading } from './PdfPreviewStatus';
import type { FilePdfPreviewProps } from './pdfPreviewProps';

/** Web and desktop: the engine's built-in PDF viewer, fed from the encrypted file download. */
export function FilePdfPreview(props: FilePdfPreviewProps) {
    // The download-to-object-URL lifecycle is media agnostic despite the hook's name.
    const { state, retry } = useSessionVideoPreview({ ...props, mimeType: 'application/pdf', enabled: props.isActive });
    const { height } = useWindowDimensions();

    if (!props.isActive) return null;
    return (
        <View style={[styles.container, { height: Math.max(320, height * 0.7) }]}>
            {state.status === 'loaded' ? (
                // Not sandboxed: Chromium refuses to run its PDF viewer in a sandboxed frame. The blob is
                // always typed application/pdf, so file content is never interpreted as a web page.
                React.createElement('iframe', {
                    'data-testid': 'file-pdf-frame',
                    src: state.uri,
                    title: t('files.pdfPreview'),
                    style: { width: '100%', height: '100%', border: 0 },
                })
            ) : state.status === 'error' ? (
                <PdfPreviewError error={state.error} onRetry={retry} />
            ) : (
                <PdfPreviewLoading filePath={props.filePath} />
            )}
        </View>
    );
}

const styles = StyleSheet.create((theme) => ({
    container: {
        width: '100%', marginBottom: 14, borderRadius: 12, overflow: 'hidden', borderWidth: 1,
        borderColor: theme.colors.border.default,
        backgroundColor: theme.colors.surface.inset,
    },
}));
