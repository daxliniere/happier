import * as React from 'react';
import { View } from 'react-native';
import { Image } from 'expo-image';
import { StyleSheet } from 'react-native-unistyles';

import { AttachmentFilePicker } from '@/components/sessions/attachments/AttachmentFilePicker';
import type { AttachmentFilePickerHandle, PickedAttachment } from '@/components/sessions/attachments/AttachmentFilePicker.types';
import { RoundButton } from '@/components/ui/buttons/RoundButton';
import { Text, TextInput } from '@/components/ui/text/Text';
import { encodeBase64 } from '@/encryption/base64';
import type { CustomModalInjectedProps } from '@/modal/types';
import type { WorkspaceIconPatch } from '@/sync/domains/session/organization/workspaceDisplay';
import { normalizeWorkspaceIconPathInput } from '@/sync/domains/session/organization/workspaceIconPath';
import { MAX_WORKSPACE_ICON_SOURCE_BYTES, MAX_WORKSPACE_ICON_UPLOAD_BYTES } from '@/sync/domains/session/organization/workspaceIconUpload';
import { createWorkspaceIconEncoder } from '@/sync/domains/session/organization/workspaceIconEncoder';
import { fitWorkspaceIconToLimit } from '@/sync/domains/session/organization/workspaceIconFit';
import { resolveWorkspaceFavicon, type ResolveWorkspaceFaviconInput } from '@/sync/ops/workspaceFavicon';
import { openLocalUploadSourceReader } from '@/sync/runtime/files/localUploadSourceReader';
import { t } from '@/text';

const styles = StyleSheet.create((theme) => ({
    body: { gap: 12, padding: 16 },
    input: {
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderWidth: 1,
        borderColor: theme.colors.border.default,
        borderRadius: 8,
        backgroundColor: theme.colors.input.background,
        color: theme.colors.text.primary,
    },
    upload: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
    previewFrame: { marginRight: 'auto', width: 56, height: 56, borderRadius: 10, overflow: 'hidden', backgroundColor: theme.colors.text.tertiary, alignItems: 'center', justifyContent: 'center' },
    previewImage: { width: 56, height: 56 },
    failed: { color: theme.colors.status.error },
    secondary: { color: theme.colors.text.secondary },
}));

type IconDialogProps = CustomModalInjectedProps & Readonly<{
    initialPath: string | null;
    initialUpload: string | null;
    workspace: Pick<ResolveWorkspaceFaviconInput, 'machineId' | 'serverId' | 'workspacePath'>;
    onSave: (patch: WorkspaceIconPatch) => Promise<void>;
}>;

type UploadPreview = Readonly<{ uri: string; fileName: string | null; decoded: boolean }>;

function readImageMime(bytes: Uint8Array): string | null {
    const startsWith = (signature: readonly number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);
    if (startsWith([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png';
    if (startsWith([255, 216, 255])) return 'image/jpeg';
    if (startsWith([71, 73, 70, 56, 55, 97]) || startsWith([71, 73, 70, 56, 57, 97])) return 'image/gif';
    if (startsWith([82, 73, 70, 70]) && startsWith([87, 69, 66, 80], 8)) return 'image/webp';
    return null;
}

export function WorkspaceIconDialog({ initialPath, initialUpload, workspace, onSave, onClose }: IconDialogProps) {
    const [path, setPath] = React.useState(initialPath ?? '');
    const [upload, setUpload] = React.useState<UploadPreview | null>(
        initialUpload ? { uri: initialUpload, fileName: null, decoded: true } : null,
    );
    const [error, setError] = React.useState<string | null>(null);
    const [uploadFailed, setUploadFailed] = React.useState(false);
    const [busy, setBusy] = React.useState<'reading' | 'processing' | 'validating' | 'saving' | 'clearing' | null>(null);
    const picker = React.useRef<AttachmentFilePickerHandle>(null);
    const activeOperation = React.useRef<AbortController | null>(null);
    const canSave = upload ? upload.decoded : Boolean(path.trim());
    React.useEffect(() => () => activeOperation.current?.abort(), []);
    const cancel = () => {
        activeOperation.current?.abort();
        onClose();
    };

    const pickFile = async (files: readonly PickedAttachment[]) => {
        const file = files[0];
        if (!file || activeOperation.current) return;
        const operation = new AbortController();
        activeOperation.current = operation;
        setBusy('reading');
        setError(null);
        setUploadFailed(false);
        try {
            const reader = await openLocalUploadSourceReader(file);
            try {
                const max = MAX_WORKSPACE_ICON_SOURCE_BYTES;
                const bytes = reader.sizeBytes !== null && reader.sizeBytes > max
                    ? null
                    : await reader.readBytes(0, reader.sizeBytes ?? max + 1);
                if (operation.signal.aborted) return;
                const mime = bytes && bytes.length <= max ? readImageMime(bytes) : null;
                if (!bytes || !mime) {
                    setUploadFailed(true);
                    setError(t('sessionsList.workspaceIconUploadInvalid', { size: max / 1024 }));
                    return;
                }
                // The stored icon has a small size budget. A bigger picture is shrunk and re-compressed
                // to fit, rather than rejected.
                setBusy('processing');
                const fitted = await fitWorkspaceIconToLimit({
                    bytes,
                    mime,
                    maxBytes: MAX_WORKSPACE_ICON_UPLOAD_BYTES,
                    encode: createWorkspaceIconEncoder({ bytes, mime, uri: file.kind === 'native' ? file.uri : null }),
                    signal: operation.signal,
                });
                if (operation.signal.aborted) return;
                if (!fitted) {
                    // The file itself was acceptable, so don't repeat the format and size rules.
                    setUploadFailed(true);
                    return;
                }
                setPath('');
                const uri = `data:${fitted.mime};base64,${encodeBase64(fitted.bytes)}`;
                const fileName = file.kind === 'web' ? file.file.name : file.name;
                setUpload((current) => ({ uri, fileName, decoded: current?.uri === uri && current.decoded }));
            } finally {
                await reader.close();
            }
        } catch {
            if (!operation.signal.aborted) {
                setUploadFailed(true);
                setError(t('errors.unknownError'));
            }
        } finally {
            activeOperation.current = null;
            if (!operation.signal.aborted) setBusy(null);
        }
    };

    const commit = async (clear: boolean) => {
        if (activeOperation.current || (!clear && !canSave)) return;
        const operation = new AbortController();
        activeOperation.current = operation;
        setBusy(clear ? 'clearing' : upload ? 'saving' : 'validating');
        setError(null);
        try {
            let patch: WorkspaceIconPatch = { iconPath: null, iconUri: clear ? null : upload?.uri ?? null };
            if (!clear && !upload) {
                const normalizedPath = normalizeWorkspaceIconPathInput(path);
                if (!normalizedPath) {
                    setError(t('sessionsList.workspaceIconInvalidPath'));
                    return;
                }
                const result = await resolveWorkspaceFavicon({ ...workspace, relativePath: normalizedPath, refresh: true });
                if (operation.signal.aborted) return;
                if (result.status !== 'found') {
                    setError(t('sessionsList.workspaceIconNotFound'));
                    return;
                }
                patch = { iconPath: normalizedPath, iconUri: null };
                setBusy('saving');
            }
            await onSave(patch);
            if (!operation.signal.aborted) onClose();
        } catch {
            if (!operation.signal.aborted) setError(t('errors.unknownError'));
        } finally {
            activeOperation.current = null;
            if (!operation.signal.aborted) setBusy(null);
        }
    };

    return (
        <View style={styles.body}>
            <AttachmentFilePicker ref={picker} multiple={false} onAttachmentsPicked={pickFile} />
            <View style={styles.upload}>
                <RoundButton size="small" title={t('files.toolbar.upload')} testID="project-icon-upload" disabled={busy !== null}
                    onPress={() => picker.current?.openFiles()} />
                {upload?.fileName ? <Text style={styles.secondary} numberOfLines={1}>{upload.fileName}</Text> : null}
            </View>
            <TextInput
                testID="project-icon-path"
                accessibilityLabel={t('sessionsList.setWorkspaceIconPromptMessage')}
                placeholder={t('sessionsList.setWorkspaceIconPromptPlaceholder')}
                style={styles.input}
                autoCapitalize="none"
                autoCorrect={false}
                editable={busy === null}
                value={path}
                onChangeText={(value) => {
                    setPath(value);
                    setUpload(null);
                    setError(null);
                    setUploadFailed(false);
                }}
            />
            <Text testID="project-icon-size-hint" style={styles.secondary}>{t('sessionsList.workspaceIconSizeHint')}</Text>
            {uploadFailed ? <Text testID="project-icon-upload-failed" accessibilityRole="alert" style={styles.failed}>{t('sessionsList.workspaceIconUploadFailed')}</Text> : null}
            {error ? <Text testID="project-icon-error" accessibilityRole="alert" style={styles.secondary}>{error}</Text> : null}
            <View style={styles.actions}>
                {upload ? (
                    // Neutral backdrop: a dark or transparent logo would vanish against the dialog.
                    <View testID="project-icon-preview" style={styles.previewFrame}>
                    <Image
                        key={upload.uri}
                        source={{ uri: upload.uri }}
                        style={styles.previewImage}
                        contentFit="contain"
                        onLoad={() => {
                            setUpload((current) => current?.uri === upload.uri && !current.decoded
                                ? { ...current, decoded: true }
                                : current);
                        }}
                        onError={() => {
                            if (upload.fileName === null) return;
                            setUpload((current) => current?.uri === upload.uri ? null : current);
                            setUploadFailed(true);
                            setError(t('sessionsList.workspaceIconUploadInvalid', { size: MAX_WORKSPACE_ICON_SOURCE_BYTES / 1024 }));
                        }}
                    />
                    </View>
                ) : null}
                <RoundButton size="small" display="inverted" title={t('sessionsList.clearWorkspaceIcon')} testID="project-icon-clear"
                    disabled={busy !== null || (!initialPath && !initialUpload && !path && !upload)} loading={busy === 'clearing'}
                    onPress={() => void commit(true)} />
                <RoundButton size="small" display="inverted" title={t('common.cancel')} testID="project-icon-cancel"
                    disabled={busy === 'saving' || busy === 'clearing'} onPress={cancel} />
                <RoundButton size="small" title={t('common.save')} testID="project-icon-save"
                    disabled={busy !== null || !canSave} loading={busy === 'saving' || busy === 'validating'}
                    onPress={() => void commit(false)} />
            </View>
        </View>
    );
}
