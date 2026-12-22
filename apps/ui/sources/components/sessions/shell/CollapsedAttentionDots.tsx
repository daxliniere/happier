import React from 'react';
import { View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';

import { StatusDot } from '@/components/ui/status/StatusDot';
import { resolveSessionRowAttentionIndicatorColor } from './row/sessionRowAttentionColors';

const DOT_SIZE = 8;

const stylesheet = StyleSheet.create(() => ({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        marginLeft: 6,
        flexShrink: 0,
    },
}));

/** Yellow (needs permission or an answer) and red (failed) dots for the sessions a collapsed heading hides. */
export const CollapsedAttentionDots = React.memo(function CollapsedAttentionDots(props: Readonly<{
    collapsed: boolean;
    hasWarning?: boolean;
    hasFailed?: boolean;
    testIdPrefix: string;
}>) {
    const { theme } = useUnistyles();
    if (!props.collapsed || (!props.hasWarning && !props.hasFailed)) return null;
    return (
        <View style={stylesheet.row} accessible={false} importantForAccessibility="no-hide-descendants">
            {props.hasWarning ? (
                <StatusDot
                    testID={`${props.testIdPrefix}-warning-dot`}
                    color={resolveSessionRowAttentionIndicatorColor({ indicator: 'permission', theme })}
                    size={DOT_SIZE}
                />
            ) : null}
            {props.hasFailed ? (
                <StatusDot
                    testID={`${props.testIdPrefix}-failed-dot`}
                    color={resolveSessionRowAttentionIndicatorColor({ indicator: 'failed', theme })}
                    size={DOT_SIZE}
                />
            ) : null}
        </View>
    );
});
