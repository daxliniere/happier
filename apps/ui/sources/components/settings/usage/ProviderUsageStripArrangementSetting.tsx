import * as React from 'react';
import { View } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';

import { AgentIcon } from '@/agents/registry/AgentIcon';
import type { AgentId } from '@/agents/catalog/catalog';
import { orderProviderUsageStripEntries } from '@/components/sessions/usage/arrangeProviderUsageStrip';
import { useProviderUsageStripAccounts } from '@/components/sessions/usage/useProviderUsageStripAccounts';
import { Switch } from '@/components/ui/forms/Switch';
import { Icon } from '@/components/ui/icons/Icon';
import { Item } from '@/components/ui/lists/Item';
import { ItemGroup } from '@/components/ui/lists/ItemGroup';
import { ReorderableList, type ReorderableListProps } from '@/components/ui/reorderableList/ReorderableList';
import { useFeatureEnabled } from '@/hooks/server/useFeatureEnabled';
import { useSettingMutable } from '@/sync/domains/state/storage';
import { t } from '@/text';

export type ProviderUsageStripArrangementEntry = Readonly<{
    key: string;
    agentId: AgentId;
    label: string;
    /** Names the login, so two accounts of one provider can be told apart. */
    detail?: string | null;
}>;

type Row = ProviderUsageStripArrangementEntry & Readonly<{ id: string }>;

/** Drag to reorder the header's usage rings; switch one off to hide it from the header. */
export function ProviderUsageStripArrangementContent(props: Readonly<{
    entries: readonly ProviderUsageStripArrangementEntry[];
    order: readonly string[];
    hiddenKeys: readonly string[];
    onChangeOrder: (order: string[]) => void;
    onChangeHiddenKeys: (hiddenKeys: string[]) => void;
}>) {
    const { theme } = useUnistyles();
    const { order, hiddenKeys, onChangeOrder, onChangeHiddenKeys } = props;
    const rows = orderProviderUsageStripEntries(props.entries, order).map((entry): Row => ({ ...entry, id: entry.key }));
    const renderItem: ReorderableListProps<Row>['renderItem'] = ({ item, renderDragHandle }) => {
        const shown = !hiddenKeys.includes(item.key);
        const toggle = (next: boolean) => onChangeHiddenKeys(next
            ? hiddenKeys.filter((key) => key !== item.key)
            : [...hiddenKeys, item.key]);
        return (
            <Item
                testID={`settings-usage-hud-ring:${item.key}`}
                title={item.label}
                subtitle={item.detail ?? undefined}
                icon={<AgentIcon agentId={item.agentId} size={24} />}
                rightElement={(
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        <Switch
                            testID={`settings-usage-hud-ring:${item.key}:shown`}
                            accessibilityLabel={t('settingsSession.providerUsageGauge.hudRingsShowA11y', { name: item.label })}
                            value={shown}
                            onValueChange={toggle}
                        />
                        {renderDragHandle({
                            testID: `settings-usage-hud-ring:${item.key}:drag`,
                            accessibilityLabel: t('settingsSession.providerUsageGauge.hudRingsReorderA11y', { name: item.label }),
                            children: <Icon name="dots-six-vertical" size={24} color={theme.colors.text.secondary} />,
                        })}
                    </View>
                )}
                showChevron={false}
            />
        );
    };
    return (
        <ItemGroup
            title={t('settingsSession.providerUsageGauge.hudRingsTitle')}
            footer={t('settingsSession.providerUsageGauge.hudRingsFooter')}
        >
            <ReorderableList
                items={rows}
                renderItem={renderItem}
                // Accounts that are not listed right now keep their saved place.
                onReorderIds={(ids) => onChangeOrder([...ids, ...order.filter((key) => !ids.includes(key))])}
            />
        </ItemGroup>
    );
}

export const ProviderUsageStripArrangementSetting = React.memo(function ProviderUsageStripArrangementSetting() {
    const enabled = useFeatureEnabled('connectedServices.quotas');
    const { entries } = useProviderUsageStripAccounts(false);
    const [order, setOrder] = useSettingMutable('providerUsageStripOrder');
    const [hiddenKeys, setHiddenKeys] = useSettingMutable('providerUsageStripHiddenKeys');
    if (!enabled || entries.length === 0) return null;
    return (
        <ProviderUsageStripArrangementContent
            entries={entries.map((entry) => ({
                key: entry.key,
                agentId: entry.agentId,
                label: entry.label,
                detail: entry.gauge?.activeAccountDisplayLabel ?? entry.profileRef?.profileId ?? null,
            }))}
            order={order}
            hiddenKeys={hiddenKeys}
            onChangeOrder={setOrder}
            onChangeHiddenKeys={setHiddenKeys}
        />
    );
});
