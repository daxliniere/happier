import * as React from 'react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';

import { Typography } from '@/constants/Typography';
import { Text } from '@/components/ui/text/Text';
import { CapacityRing, getConcentricCapacityRingSize } from '@/components/ui/progress/CapacityRing';

import { resolveTokenUsageProgressRatio } from './tokenUsageFormatting';
import { resolveTokenUsageToneColor, type TokenUsageTone } from './tokenUsageTone';
import { resolveUsageArc, useFullUsageNumberStyle, useRemainingUsageColor } from './useRemainingUsageColor';

type TokenUsageRingMeter = Readonly<{
    used: number;
    limit: number | null | undefined;
    tone?: TokenUsageTone;
    /** When set (and the coloured-rings setting is on) the ring colour follows this remaining %, overriding `tone`. */
    remainingPct?: number;
}>;

export type TokenUsageRingProps = TokenUsageRingMeter & Readonly<{
    label: string;
    value: string;
    /** Per-window fills and tones, outermost first; the center value is independent. */
    rings?: readonly TokenUsageRingMeter[];
    /** `remaining` draws a countdown ring that ends at 12 o'clock (see {@link CapacityRing}). */
    measures?: 'progress' | 'remaining';
    size?: number;
    strokeWidth?: number;
    testID?: string;
    ringTestID?: string;
    valueTestID?: string;
    /** The value is a remaining allowance, so a full one is drawn to stand out. */
    highlightFull?: boolean;
    progressTestID?: string;
}>;

/**
 * Token-budget usage ring. A thin, token-domain wrapper over the shared
 * {@link CapacityRing}: it owns the token tone→color mapping and the centered
 * `used / limit` label, and delegates all ring geometry to the canonical
 * primitive so the gauge never drifts from the connected-service capacity rings.
 */
export function TokenUsageRing(props: TokenUsageRingProps) {
    const { theme } = useUnistyles();
    const progressRatio = React.useMemo(
        () => resolveTokenUsageProgressRatio({ used: props.used, limit: props.limit }),
        [props.limit, props.used],
    );
    const remainingUsageColor = useRemainingUsageColor();
    const resolveColor = (meter: TokenUsageRingMeter) => remainingUsageColor(meter.remainingPct)
        ?? resolveTokenUsageToneColor({
            tone: meter.tone ?? 'neutral',
            neutralColor: theme.colors.text.secondary,
            warningColor: theme.colors.state.neutral.foreground,
            criticalColor: theme.colors.state.danger.foreground,
        });
    const toneColor = resolveColor(props);
    const fullStyle = useFullUsageNumberStyle(props.highlightFull ? props.value : null, VALUE_TYPE);

    return (
        <CapacityRing
            measures={props.measures}
            ratio={progressRatio}
            rings={props.rings?.map((meter) => ({
                ratio: resolveTokenUsageProgressRatio(meter),
                ...resolveUsageArc(meter.remainingPct, resolveColor(meter)),
            }))}
            size={getConcentricCapacityRingSize(props.size ?? 20, props.rings?.length ?? 1, props.strokeWidth ?? 2)}
            strokeWidth={props.strokeWidth ?? 2}
            color={toneColor}
            trackColor={resolveUsageArc(props.remainingPct, toneColor).trackColor}
            testID={props.testID}
            ringTestID={props.ringTestID}
            progressTestID={props.progressTestID}
            accessibilityLabel={props.label}
        >
            <Text
                testID={props.valueTestID}
                style={[styles.value, { color: toneColor }, fullStyle]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.5}
            >
                {props.value}
            </Text>
        </CapacityRing>
    );
}

const VALUE_TYPE = { fontSize: 8, lineHeight: 8 } as const;

const styles = StyleSheet.create(() => ({
    value: {
        ...VALUE_TYPE,
        textAlign: 'center',
        ...Typography.default(),
    },
}));
