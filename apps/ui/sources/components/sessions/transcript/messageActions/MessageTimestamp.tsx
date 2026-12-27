import * as React from 'react';
import { Platform, Pressable, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';

import { CopiedPill } from '@/components/ui/copy/CopiedPill';
import { useTemporaryCopyFeedback } from '@/components/ui/copy/useTemporaryCopyFeedback';
import { popupOutlineStyle } from '@/components/ui/overlays/popupOutlineStyle';
import { Text } from '@/components/ui/text/Text';
import { Modal } from '@/modal';
import { storage } from '@/sync/domains/state/storage';
import { resolveServerIdForSessionIdFromLocalState } from '@/sync/runtime/orchestration/serverScopedRpc/resolveServerIdForSessionIdFromLocalCache';
import { t } from '@/text';
import { getSessionName } from '@/utils/sessions/sessionUtils';
import { setClipboardStringSafe } from '@/utils/ui/clipboard';

export type MessageReferenceTarget = Readonly<{ sessionId: string; seq: number | null }>;

const DOUBLE_PRESS_MS = 400;

/**
 * A Markdown session link that names one message: pasted into another session it is a clickable link
 * for the reader, and carries the session id and sequence number an agent needs to read the message.
 */
function buildMessageReference(sessionId: string, seq: number): string {
    const state = storage.getState();
    const session = state.sessions[sessionId];
    const serverId = resolveServerIdForSessionIdFromLocalState(state, sessionId);
    const serverQuery = serverId ? `&serverId=${encodeURIComponent(serverId)}` : '';
    const title = (session ? getSessionName(session) : sessionId).replace(/[\r\n]+/g, ' ');
    const label = t('transcript.messageReference', { seq, title }).replace(/[\\[\]]/g, '\\$&');
    return `[${label}](/session/${encodeURIComponent(sessionId)}?jumpSeq=${seq}${serverQuery})`;
}

export function MessageTimestamp(props: Readonly<{
    messageId: string;
    text: string;
    inverted: boolean;
    referenceTarget?: MessageReferenceTarget;
}>): React.ReactElement {
    const { theme } = useUnistyles();
    const { copiedKey, markCopied, clearCopiedFeedback } = useTemporaryCopyFeedback();
    const lastPressAt = React.useRef(0);
    const sessionId = props.referenceTarget?.sessionId;
    const seq = props.referenceTarget?.seq ?? null;

    const handlePress = React.useCallback(async () => {
        if (sessionId === undefined || seq === null) return;
        const now = Date.now();
        const isSecondPress = now - lastPressAt.current <= DOUBLE_PRESS_MS;
        lastPressAt.current = isSecondPress ? 0 : now;
        if (!isSecondPress) return;
        if (await setClipboardStringSafe(buildMessageReference(sessionId, seq))) {
            markCopied();
        } else {
            clearCopiedFeedback();
            Modal.alert(t('common.error'), t('items.failedToCopyToClipboard'));
        }
    }, [clearCopiedFeedback, markCopied, seq, sessionId]);

    const label = (
        <Text
            testID={`transcript-message-timestamp:${props.messageId}`}
            selectable={seq === null}
            style={styles.timestampText}
        >
            {props.text}
        </Text>
    );

    return (
        <View
            testID={`transcript-message-timestamp-box:${props.messageId}`}
            style={[styles.container, props.inverted ? styles.containerInverted : null]}
        >
            {seq === null || sessionId === undefined ? label : (
                <Pressable
                    testID={`transcript-message-timestamp-press:${props.messageId}`}
                    onPress={handlePress}
                    // Never null: the native Unistyles Pressable wrapper runs Object.keys on this value.
                    style={Platform.OS === 'web' ? styles.webPressable : undefined}
                >
                    {label}
                </Pressable>
            )}
            {copiedKey === null ? null : (
                <View style={styles.toast} pointerEvents="none">
                    <CopiedPill
                        visible
                        label={`${t('common.copied')}!`}
                        testID={`transcript-message-reference-copied:${props.messageId}`}
                        style={popupOutlineStyle(theme)}
                    />
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create((theme) => ({
    container: {
        marginRight: 8,
    },
    containerInverted: {
        marginLeft: 12,
        marginRight: 0,
    },
    webPressable: {
        cursor: 'pointer',
        userSelect: 'none',
    },
    timestampText: {
        color: theme.colors.text.tertiary,
        fontSize: 11,
        lineHeight: 16,
    },
    // Above the timestamp: the row sits at the message's bottom edge, so there is no room below.
    toast: {
        position: 'absolute',
        left: 0,
        bottom: '100%',
        marginBottom: 4,
        flexDirection: 'row',
        width: 160,
    },
}));
