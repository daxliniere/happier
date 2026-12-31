import * as React from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';

import { GlassPanel } from '@/components/ui/glass/GlassPanel';
import { Text } from '@/components/ui/text/Text';
import { t } from '@/text';
import { Icon } from '@/components/ui/icons/Icon';
import { PressableSurface } from '@/components/ui/interaction/PressableSurface';

// Serves three pills: `direction="top"` is "Jump to top" (its `busy` state shows while older
// history is paged in; pressing it while busy cancels the load); `direction="message"` is "Jump to
// message" (up caret, hover `tooltip`, same busy behaviour); `direction="bottom"` is the live-tail pill.
export const JumpToBottomButton = React.memo(function JumpToBottomButton(props: {
    count: number;
    onPress: () => void;
    busy?: boolean;
    direction?: 'top' | 'bottom' | 'message';
    presentation?: 'standard' | 'activity';
    /** Arrows only, whatever the screen size: set by the host when the message pane is narrow. */
    compact?: boolean;
    tooltip?: string;
    testID?: string;
}) {
    const { theme, rt } = useUnistyles();
    const isTop = props.direction === 'top';
    const isMessage = props.direction === 'message';
    const isBottom = !isTop && !isMessage;
    const label = isTop
        ? t(props.busy ? 'settingsSession.transcript.jumpToTopButtonLoadingLabel' : 'settingsSession.transcript.jumpToTopButtonLabel')
        : isMessage
            ? t('settingsSession.transcript.jumpToMessageButtonLabel')
            : t('settingsSession.transcript.jumpToBottomButtonLabel');
    const accessibilityLabel = isBottom && props.count > 0
        ? t('settingsSession.transcript.jumpToBottomButtonNewActivityLabel', { count: props.count })
        : label;
    const compact = props.compact === true || props.presentation === 'activity' || rt.breakpoint === 'xs' || rt.breakpoint === 'sm' || rt.breakpoint === 'md';
    const body = (
        <>
            {isBottom && props.count > 0 ? (
                <View style={styles.badge}>
                    <Text style={styles.badgeText}>{String(props.count)}</Text>
                </View>
            ) : null}
            {!compact ? (
                <Text style={styles.label} numberOfLines={1}>
                    {label}
                </Text>
            ) : null}
            {props.busy ? (
                <ActivityIndicator size="small" color={theme.colors.text.primary} />
            ) : (
                <Icon name={isBottom ? 'caret-down' : isTop ? 'caret-double-up' : 'caret-up'} size={16} color={theme.colors.text.primary} />
            )}
        </>
    );
    return (
        <GlassPanel
            // Match the tab bar's glass look: default solid fill (surface.base), not a
            // grey elevated fill. A small floating control, so a much lighter cast
            // shadow and no inset (the bar's full-strength depth reads too heavy here).
            shadowLevel={2}
            innerShadow={false}
        >
            {isMessage ? (
                <PressableSurface
                    testID={props.testID}
                    onPress={props.onPress}
                    accessibilityLabel={accessibilityLabel}
                    accessibilityHint={props.tooltip}
                    webTooltip={props.tooltip}
                    style={[styles.row, compact && styles.compactRow]}
                >
                    {body}
                </PressableSurface>
            ) : (
                <Pressable
                    testID={props.testID}
                    onPress={props.onPress}
                    accessibilityRole="button"
                    accessibilityLabel={accessibilityLabel}
                    style={({ pressed }) => [styles.row, compact && styles.compactRow, pressed && { opacity: 0.92 }]}
                >
                    {body}
                </Pressable>
            )}
        </GlassPanel>
    );
});

const styles = StyleSheet.create((theme) => ({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
    },
    compactRow: {
        minWidth: 40,
        height: 40,
        paddingHorizontal: 8,
        paddingVertical: 0,
        justifyContent: 'center',
        gap: 6,
    },
    badge: {
        minWidth: 18,
        height: 18,
        paddingHorizontal: 6,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.accent.blue,
    },
    badgeText: {
        fontSize: 11,
        fontWeight: '700',
        color: theme.colors.surface.base,
    },
    label: {
        fontSize: 13,
        fontWeight: '600',
        color: theme.colors.text.primary,
    },
}));
