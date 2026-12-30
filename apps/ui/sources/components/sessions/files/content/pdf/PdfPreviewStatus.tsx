import * as React from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { RoundButton } from '@/components/ui/buttons/RoundButton';
import { ActivitySpinner } from '@/components/ui/feedback/ActivitySpinner';
import { Text } from '@/components/ui/text/Text';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';

export function PdfPreviewLoading(props: Readonly<{ filePath: string }>) {
    return (
        <View testID="file-pdf-loading" style={styles.status} accessibilityLiveRegion="polite" pointerEvents="none">
            <ActivitySpinner size="small" />
            <Text style={styles.label}>{t('files.loadingFile', { fileName: props.filePath.split(/[\\/]/).at(-1) ?? props.filePath })}</Text>
        </View>
    );
}

export function PdfPreviewError(props: Readonly<{ error: string; onRetry: () => void }>) {
    return (
        <View testID="file-pdf-error" style={styles.status} accessibilityLiveRegion="polite">
            <Text style={styles.error}>{props.error}</Text>
            <RoundButton testID="file-pdf-retry" title={t('common.retry')} onPress={props.onRetry} style={styles.retry} />
        </View>
    );
}

const styles = StyleSheet.create((theme) => ({
    status: {
        position: 'absolute', top: 0, bottom: 0, left: 0, right: 0,
        alignItems: 'center', justifyContent: 'center', padding: 16, gap: 12,
        backgroundColor: theme.colors.surface.inset,
    },
    label: { color: theme.colors.text.secondary, textAlign: 'center', ...Typography.default() },
    error: { color: theme.colors.state.danger.foreground, textAlign: 'center', ...Typography.default() },
    retry: { minHeight: 48, minWidth: 48 },
}));
