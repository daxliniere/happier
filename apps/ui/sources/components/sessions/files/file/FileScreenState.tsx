import * as React from 'react';
import { Image, Platform, Pressable, View } from 'react-native';
import { ActivitySpinner } from '@/components/ui/feedback/ActivitySpinner';

import { parseSafeNativeSvgXml, SafeNativeSvgXml } from '@/components/ui/media/SafeNativeSvgXml';
import { Text } from '@/components/ui/text/Text';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { decodeBase64 } from '@/encryption/base64';
import { SessionPaneLazyLoader } from '@/components/sessions/panes/SessionPaneLazyLoader';
import { Modal } from '@/modal';
import { canPreviewPdf } from '@/components/sessions/files/content/pdf/pdfPreviewSupport';

const loadFileVideoPreview = async () => (await import('@/components/sessions/files/content/FileVideoPreview')).FileVideoPreview;
const loadFilePdfPreview = async () => (await import('@/components/sessions/files/content/pdf/FilePdfPreview')).FilePdfPreview;

type FileStateProps = {
    theme: any;
};

function getBasename(path: string): string {
    const parts = path.split('/');
    const last = parts.at(-1) ?? path;
    return last || path;
}

export function FileLoadingState({ theme, filePath }: FileStateProps & { filePath: string }) {
    const fileName = getBasename(filePath);
    return (
        <View
            style={{
                flex: 1,
                backgroundColor: theme.colors.surface.base,
                justifyContent: 'center',
                alignItems: 'center',
            }}
        >
            <ActivitySpinner size="small" color={theme.colors.text.secondary} />
            <Text
                style={{
                    marginTop: 16,
                    fontSize: 16,
                    color: theme.colors.text.secondary,
                    ...Typography.default(),
                }}
            >
                {t('files.loadingFile', { fileName })}
            </Text>
        </View>
    );
}

export function FileErrorState({ theme, filePath, error, onRetry }: FileStateProps & { filePath: string; error: string; onRetry: () => void }) {
    return (
        <View
            style={{
                flex: 1,
                backgroundColor: theme.colors.surface.base,
                justifyContent: 'center',
                alignItems: 'center',
                padding: 20,
            }}
        >
            <Text
                style={{
                    fontSize: 18,
                    color: theme.colors.state.danger.foreground,
                    marginBottom: 8,
                    ...Typography.default('semiBold'),
                }}
            >
                {t('common.error')}
            </Text>
            <Text
                style={{
                    fontSize: 16,
                    color: theme.colors.text.secondary,
                    textAlign: 'center',
                    ...Typography.default(),
                }}
            >
                {error}
            </Text>
            <Text
                style={{
                    fontSize: 14,
                    color: theme.colors.text.secondary,
                    textAlign: 'center',
                    marginTop: 8,
                    ...Typography.default(),
                }}
            >
                {filePath}
            </Text>
            <Pressable
                accessibilityRole="button"
                onPress={onRetry}
                style={{
                    marginTop: 16,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: theme.colors.border.default,
                    backgroundColor: theme.colors.surface.inset ?? theme.colors.surface.base,
                }}
            >
                <Text style={{ fontSize: 14, color: theme.colors.text.primary, ...Typography.default('semiBold') }}>
                    {t('common.retry')}
                </Text>
            </Pressable>
        </View>
    );
}

export function FileBinaryState({ theme, filePath, imagePreviewUri, imagePreviewSvgXml, imagePreviewLoading = false, sessionId, videoMimeType, videoPreviewRevision, pdfPreview, isActive = true }: FileStateProps & {
    filePath: string;
    imagePreviewUri?: string | null;
    imagePreviewSvgXml?: string | null;
    /** True while a supported image is still being fetched. */
    imagePreviewLoading?: boolean;
    sessionId?: string;
    videoMimeType?: string | null;
    videoPreviewRevision?: string | null;
    /** Present for PDF files; the preview still depends on the runtime being able to show one. */
    pdfPreview?: Readonly<{ revision?: string | null }> | null;
    isActive?: boolean;
}) {
    const showPdf = Boolean(sessionId && pdfPreview && canPreviewPdf());
    const svgXml = React.useMemo(() => {
        if (typeof imagePreviewSvgXml === 'string' && imagePreviewSvgXml.trim().length > 0) {
            return imagePreviewSvgXml;
        }
        if (Platform.OS === 'web') return null;
        if (typeof imagePreviewUri !== 'string') return null;
        if (!imagePreviewUri.startsWith('data:image/svg+xml')) return null;
        const base64Index = imagePreviewUri.indexOf('base64,');
        if (base64Index < 0) return null;
        const base64 = imagePreviewUri.slice(base64Index + 'base64,'.length);
        if (!base64) return null;
        try {
            const bytes = decodeBase64(base64, 'base64');
            const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
            return decoded.includes('<svg') ? decoded : null;
        } catch {
            return null;
        }
    }, [imagePreviewSvgXml, imagePreviewUri]);

    const [undecodableImageUri, setUndecodableImageUri] = React.useState<string | null>(null);
    // An SVG that fails validation renders as nothing, so it counts as not displayable.
    const svgRejected = React.useMemo(() => svgXml !== null && parseSafeNativeSvgXml(svgXml) === null, [svgXml]);
    const showImage = typeof imagePreviewUri === 'string'
        && imagePreviewUri.trim().length > 0
        && imagePreviewUri !== undecodableImageUri
        && !svgRejected;
    const showImageLoading = !showImage && imagePreviewLoading;
    const showVideo = Boolean(sessionId && videoMimeType);
    const imageFrameStyle = {
        width: '100%',
        maxWidth: 720,
        height: 320,
        borderRadius: 12,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: theme.colors.border.default,
        backgroundColor: theme.colors.surface.inset ?? theme.colors.surface.base,
        marginBottom: 14,
    } as const;

    return (
        <View
            style={{
                flex: 1,
                backgroundColor: theme.colors.surface.base,
                justifyContent: 'center',
                alignItems: 'center',
                padding: 20,
            }}
        >
            {sessionId && videoMimeType ? (
                <SessionPaneLazyLoader
                    key={JSON.stringify([sessionId, filePath, videoPreviewRevision])}
                    testID="file-video-module-loading"
                    load={loadFileVideoPreview}
                    props={{ sessionId, filePath, mimeType: videoMimeType, revision: videoPreviewRevision, isActive }}
                />
            ) : null}
            {showPdf && sessionId ? (
                <View style={{ width: '100%' }}>
                    <SessionPaneLazyLoader
                        key={JSON.stringify([sessionId, filePath])}
                        testID="file-pdf-module-loading"
                        load={loadFilePdfPreview}
                        props={{ sessionId, filePath, revision: pdfPreview?.revision, isActive }}
                    />
                </View>
            ) : null}
            {showImageLoading ? (
                <View
                    testID="file-image-preview-loading"
                    style={[imageFrameStyle, { justifyContent: 'center', alignItems: 'center', gap: 10 }]}
                >
                    <ActivitySpinner size="small" color={theme.colors.text.secondary} animationEnabled={isActive} />
                    <Text style={{ fontSize: 14, color: theme.colors.text.secondary, ...Typography.default() }}>
                        {t('common.loading')}
                    </Text>
                </View>
            ) : null}
            {showImage ? (
                <Pressable
                    testID="file-image-preview"
                    accessibilityRole="imagebutton"
                    accessibilityLabel={`${t('common.open')}: ${filePath}`}
                    disabled={!sessionId}
                    onPress={async () => {
                        if (!sessionId) return;
                        const { AttachmentImagePreviewModal } = await import('@/components/sessions/attachments/preview/AttachmentImagePreviewModal');
                        Modal.show({
                            component: AttachmentImagePreviewModal,
                            props: { images: [{ kind: 'session-image', sessionId, filePath, title: getBasename(filePath) }] },
                        });
                    }}
                    style={imageFrameStyle}
                >
                    {svgXml ? (
                        <SafeNativeSvgXml xml={svgXml} width="100%" height="100%" />
                    ) : (
                        <Image
                            source={{ uri: imagePreviewUri }}
                            resizeMode="contain"
                            style={{ width: '100%', height: '100%' }}
                            accessibilityLabel={t('files.binaryFile')}
                            onError={() => setUndecodableImageUri(imagePreviewUri)}
                        />
                    )}
                </Pressable>
            ) : null}
            {showImage || showImageLoading ? null : <Text
                style={{
                    fontSize: 18,
                    color: theme.colors.text.secondary,
                    marginBottom: 8,
                    ...Typography.default('semiBold'),
                }}
            >
                {showPdf ? t('files.pdfPreview') : showVideo ? t('files.videoPreview') : t('files.binaryFile')}
            </Text>}
            {showImage || showImageLoading || showPdf || showVideo ? null : <Text
                style={{
                    fontSize: 16,
                    color: theme.colors.text.secondary,
                    textAlign: 'center',
                    ...Typography.default(),
                }}
            >
                {t('files.cannotDisplayBinary')}
            </Text>}
            <Text
                style={{
                    fontSize: 14,
                    color: theme.colors.text.secondary,
                    textAlign: 'center',
                    marginTop: 8,
                    ...Typography.default(),
                }}
            >
                {filePath}
            </Text>
        </View>
    );
}
