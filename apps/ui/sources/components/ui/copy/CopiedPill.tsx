import * as React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import { t } from '@/text';
import { Text } from '@/components/ui/text/Text';
import { Icon } from '@/components/ui/icons/Icon';

type CopiedPillProps = Readonly<{
    visible: boolean;
    testID?: string;
    label?: string;
    style?: StyleProp<ViewStyle>;
    /** Multiplies the pill's icon, text, gap and padding. Defaults to 1. */
    scale?: number;
}>;

export function CopiedPill(props: CopiedPillProps) {
    if (!props.visible) return null;

    const label = props.label ?? t('common.copied');
    const scale = props.scale ?? 1;

    return (
        <View
            testID={props.testID}
            pointerEvents="none"
            accessibilityRole="text"
            accessibilityLabel={label}
            accessibilityLiveRegion="polite"
            style={[
                styles.container,
                scale === 1
                    ? null
                    : {
                        gap: 4 * scale,
                        paddingHorizontal: 8 * scale,
                        paddingVertical: 3 * scale,
                    },
                props.style,
            ]}
        >
            <Icon name="check" size={14 * scale} color={styles.icon.color} />
            <Text
                style={[
                    styles.label,
                    scale === 1 ? null : { fontSize: 12 * scale, lineHeight: 16 * scale },
                ]}
            >
                {label}
            </Text>
        </View>
    );
}

const styles = StyleSheet.create((theme) => ({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: theme.colors.border.default,
        backgroundColor: theme.colors.surface.elevated,
        paddingHorizontal: 8,
        paddingVertical: 3,
    },
    icon: {
        color: theme.colors.state.success.foreground,
    },
    label: {
        color: theme.colors.text.primary,
        fontSize: 12,
        lineHeight: 16,
    },
}));
