import * as React from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native-unistyles';

import type { AgentId } from '@/agents/catalog/catalog';
import type { ConnectedServiceQuotaGaugeViewModel } from '@/sync/domains/connectedServices/connectedServiceQuotaGauge';

import { AgentIcon } from '@/agents/registry/AgentIcon';
import { AgentInputContentPopover } from '@/components/sessions/agentInput/components/AgentInputContentPopover';
import { Text } from '@/components/ui/text/Text';
import { Typography } from '@/constants/Typography';
import { HorizontalOverflowScrollView } from '@/components/ui/scroll/HorizontalOverflowScrollView';
import { useProviderUsageAutoRefresh } from '@/hooks/server/connectedServices/useProviderUsageAutoRefresh';
import { useSetting } from '@/sync/domains/state/storage';
import { t } from '@/text';

import { arrangeProviderUsageStripEntries } from './arrangeProviderUsageStrip';
import { formatProviderUsageAccessibilityValue } from './connectedServiceQuotaGaugeFormatter';
import { ProviderUsageDetails } from './ProviderUsageDetails';
import { ProviderUsageRing } from './ProviderUsageRing';
import { useProviderUsageStripAccounts } from './useProviderUsageStripAccounts';

const STRIP_ICON_SIZE = 12;
const PROVIDER_TOUCH_TARGET_SIZE = 48;
// A provider's icon and ring take about 34, so a 48 slot left dead space after every ring and pushed
// the last ring past the end of a crowded header. The whole strip is one touch target (48 wide, above).
const PROVIDER_ITEM_MIN_WIDTH = 40;
const PROVIDER_GAP = 4;
const PANEL_ACCESSIBILITY_ACTIONS = [{ name: 'escape' }] as const;

/**
 * Remaining usage for every configured provider (one with a connected profile or a recorded native
 * login), pinned at the top of the sessions pane. Tapping a provider's rings opens the same usage
 * details for all providers in one panel and refreshes all providers; tapping the panel closes it. A configured provider whose figures
 * are unavailable keeps an empty grey ring; only unconfigured providers are left out.
 */
export const ProviderUsageStrip = React.memo(function ProviderUsageStrip() {
    const { entries, refreshAgent } = useProviderUsageStripAccounts(true);
    const order = useSetting('providerUsageStripOrder');
    const hiddenKeys = useSetting('providerUsageStripHiddenKeys');
    useProviderUsageAutoRefresh();
    // A hidden account is left out of both the header and the panel it opens.
    return (
        <ProviderUsageStripContent
            entries={arrangeProviderUsageStripEntries(entries, order, hiddenKeys)}
            onRefresh={refreshAgent}
        />
    );
});

export type ProviderUsageStripEntry = Readonly<{
    key: string;
    agentId: AgentId;
    /** Provider name, numbered ("Claude 2") only when that provider has several accounts. */
    label: string;
    gauge: ConnectedServiceQuotaGaugeViewModel | null;
}>;

/**
 * The strip's presentation; quota subscriptions stay at its connected owner above. One ring per
 * account, in order; account numbers appear only in the opened panel's headings.
 */
export function ProviderUsageStripContent({ entries, onRefresh }: Readonly<{
    /** The header's rings and the opened panel's sections, in the same order. */
    entries: readonly ProviderUsageStripEntry[];
    onRefresh: (agentId: AgentId) => void;
}>) {
    const styles = stylesheet;
    const { height: windowHeight } = useWindowDimensions();
    const safeAreaInsets = useSafeAreaInsets();
    const anchorRef = React.useRef<React.ElementRef<typeof View>>(null);
    const [open, setOpen] = React.useState(false);
    const firstAgentId = entries[0]?.agentId;
    if (entries.length === 0 || !firstAgentId) return null;
    // Constrain popover height to available space below status bar and above nav bar,
    // reserving clear space above the bottom navigation buttons for dismissal
    const maxHeight = Math.max(0, windowHeight - safeAreaInsets.top - safeAreaInsets.bottom);
    const minDismissSpace = 64; // Clear space above bottom navigation buttons
    const constrainedMaxHeight = Math.max(0, maxHeight - minDismissSpace);
    return (
        <>
            <Pressable
                ref={anchorRef}
                collapsable={false}
                testID="sessions-provider-usage-strip"
                style={styles.strip}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                accessibilityLabel={t('agentInput.providerUsage.accessibilityLabel', {
                    value: entries.map((entry) => formatProviderUsageAccessibilityValue(
                        [`${entry.label} ${entry.gauge?.badgeLabel ?? t('common.unavailable')}`], entry.gauge?.outOfDate,
                    )).join(', '),
                })}
                onPress={() => {
                    onRefresh(firstAgentId);
                    setOpen((previous) => !previous);
                }}
            >
                <HorizontalOverflowScrollView
                    contentContainerStyle={styles.providers}
                    showsHorizontalScrollIndicator={false}
                    scrollHorizontallyOnWheel
                    dragHorizontallyOnMouse
                >
                    {entries.map((entry) => (
                        <View
                            key={entry.key}
                            testID={`sessions-provider-usage-item:${entry.key}`}
                            style={styles.item}
                        >
                            <AgentIcon agentId={entry.agentId} size={STRIP_ICON_SIZE} />
                            <ProviderUsageRing gauge={entry.gauge} testID={`sessions-provider-usage:${entry.key}`} />
                        </View>
                    ))}
                </HorizontalOverflowScrollView>
            </Pressable>
            <AgentInputContentPopover
                open={open}
                anchorRef={anchorRef}
                placement="bottom"
                onRequestClose={() => setOpen(false)}
                maxHeightCap={constrainedMaxHeight}
                maxWidthCap={420}
                outsidePointerEventsMode="full"
                testID="sessions-provider-usage-popover"
                content={open ? (
                    // The panel has no controls and can fill a phone screen, so a tap on it closes it.
                    // `accessible={false}` keeps its figures individually readable by screen readers, who
                    // dismiss it with the platform's standard escape gesture (iOS handler plus the shared action).
                    <Pressable
                        testID="sessions-provider-usage-sections"
                        accessible={false}
                        accessibilityActions={PANEL_ACCESSIBILITY_ACTIONS}
                        onAccessibilityEscape={() => setOpen(false)}
                        onAccessibilityAction={(event) => {
                            if (event.nativeEvent.actionName === 'escape') setOpen(false);
                        }}
                        onPress={() => setOpen(false)}
                    >
                        {entries.map(({ key, agentId, label, gauge }) => {
                            return (
                                <View key={key} testID={`sessions-provider-usage-section:${key}`} style={styles.section}>
                                    {gauge ? (
                                        <ProviderUsageDetails viewModel={gauge} leading={(
                                            <>
                                                <AgentIcon agentId={agentId} size={STRIP_ICON_SIZE} />
                                                <ProviderUsageRing gauge={gauge} />
                                            </>
                                        )} />
                                    ) : (
                                        <View style={styles.unavailable}>
                                            <View style={styles.item}>
                                                <AgentIcon agentId={agentId} size={STRIP_ICON_SIZE} />
                                                <ProviderUsageRing gauge={null} />
                                                <Text style={styles.providerName}>{label}</Text>
                                            </View>
                                            <Text style={styles.unavailableLabel}>{t('common.unavailable')}</Text>
                                        </View>
                                    )}
                                </View>
                            );
                        })}
                    </Pressable>
                ) : null}
            />
        </>
    );
}

const stylesheet = StyleSheet.create((theme) => ({
    strip: {
        // Every account's ring shows while the header has room; only a crowded header makes the
        // strip shrink, and then the remaining rings stay horizontally reachable.
        minWidth: PROVIDER_TOUCH_TARGET_SIZE,
        flexShrink: 1,
    },
    providers: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: PROVIDER_GAP,
    },
    item: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        minHeight: PROVIDER_TOUCH_TARGET_SIZE,
        minWidth: PROVIDER_ITEM_MIN_WIDTH,
    },
    section: {
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.border.subtle,
    },
    unavailable: {
        paddingHorizontal: 18,
        paddingVertical: 16,
        gap: 8,
    },
    providerName: {
        ...Typography.header(),
        color: theme.colors.text.primary,
    },
    unavailableLabel: {
        ...Typography.default(),
        color: theme.colors.text.secondary,
    },
}));
