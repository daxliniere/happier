import * as React from 'react';
import { View } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';

import { CapacityRing, getConcentricCapacityRingSize } from '@/components/ui/progress/CapacityRing';
import { TokenUsageRing, type TokenUsageRingProps } from './TokenUsageRing';
import type { ConnectedServiceQuotaRingGauge } from '@/sync/domains/connectedServices/connectedServiceQuotaGauge';
import { t } from '@/text';
import { formatProviderUsageAccessibilityValue } from './connectedServiceQuotaGaugeFormatter';

const RAIL_RING_SIZE = 18;
// Faded, not hidden: the last good figures stay readable while marked as unconfirmed.
const OUT_OF_DATE_OPACITY = 0.45;

export function getProviderUsageRingSize(gauge: ConnectedServiceQuotaRingGauge, baseSize = RAIL_RING_SIZE): number {
    // The outer size TokenUsageRing draws; it grows the base size for each extra concentric ring.
    return getConcentricCapacityRingSize(baseSize, gauge.usageRings.length, 2);
}

/**
 * One Agent row's usage ring in the picker rail. A row without a gauge (Agent not
 * installed, not configured, or with no usage source) shows an empty, light-grey
 * ring with no number, so it reads as "nothing to show" rather than a selection control.
 */
export function ProviderUsageRing(props: Readonly<{
    gauge: ConnectedServiceQuotaRingGauge | null;
    testID?: string;
    ringTestID?: string;
    valueTestID?: string;
    size?: number;
}>) {
    const { theme } = useUnistyles();
    if (!props.gauge) {
        return (
            <CapacityRing
                ratio={0}
                size={RAIL_RING_SIZE}
                strokeWidth={2}
                trackColor={theme.colors.border.subtle}
                testID={props.testID}
            />
        );
    }
    const gauge = props.gauge;
    const limits = gauge.usageRings.length > 0 ? gauge.usageRings : [gauge];
    const rings = limits.map((ring) => ({
        used: ring.remainingPct ?? 100 - ring.usedPct,
        limit: 100,
        remainingPct: ring.remainingPct ?? 100 - ring.usedPct,
        tone: ring.tone === 'critical' ? 'critical' : ring.tone === 'warning' ? 'warning' : 'neutral',
    } satisfies NonNullable<TokenUsageRingProps['rings']>[number]));
    const label = t('agentInput.providerUsage.accessibilityLabel', {
        value: formatProviderUsageAccessibilityValue([gauge.ringValueAccessibilityLabel, gauge.usageRings.length > 1
            ? gauge.usageRings.map((ring) => `${ring.label} ${ring.valueLabel}`).join(', ')
            : gauge.badgeLabel], gauge.outOfDate),
    });
    const ring = (
        <TokenUsageRing
            {...rings[0]}
            rings={rings}
            label={label}
            value={gauge.ringValueLabel}
            highlightFull
            measures="remaining"
            size={props.size ?? RAIL_RING_SIZE}
            testID={props.testID}
            ringTestID={props.ringTestID}
            valueTestID={props.valueTestID}
        />
    );
    if (!gauge.outOfDate) return ring;
    return (
        <View
            testID={props.testID ? `${props.testID}:out-of-date` : undefined}
            style={{ opacity: OUT_OF_DATE_OPACITY }}
        >
            {ring}
        </View>
    );
}
