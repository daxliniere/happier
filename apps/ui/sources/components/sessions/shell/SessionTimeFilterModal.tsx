import * as React from 'react';
import { ScrollView, View } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';

import { RoundButton } from '@/components/ui/buttons/RoundButton';
import { SelectionTiles } from '@/components/ui/forms/SelectionTiles';
import { Text, TextInput } from '@/components/ui/text/Text';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import type { CustomModalInjectedProps } from '@/modal/types';
import { t } from '@/text';
import { sessionTimeCutoff, type SessionTimeFilter } from './sessionTimeFilter';

export function useSessionTimeFilter() {
    const [value, setValue] = React.useState<SessionTimeFilter | null>(null);
    return React.useMemo(() => ({
        value,
        listOptions: value ? { includeInactiveForTimeFilter: true } : {},
        clear: () => setValue(null),
        edit: () => Modal.show({
            component: SessionTimeFilterModal,
            props: { initial: value, onApply: setValue },
            chrome: {
                kind: 'card',
                title: t('sessionsList.timeFilter.title'),
                dimensions: { width: 440, maxHeightRatio: 0.86, size: 'md' },
            },
            closeOnBackdrop: true,
        }),
    }), [value]);
}

export type SessionTimeFilterControl = ReturnType<typeof useSessionTimeFilter>;

export function SessionTimeFilterModal(props: CustomModalInjectedProps & Readonly<{
    initial: SessionTimeFilter | null;
    onApply: (filter: SessionTimeFilter) => void;
}>) {
    const { theme } = useUnistyles();
    const [draft, setDraft] = React.useState<SessionTimeFilter>(props.initial ?? {
        mode: 'duration', days: '', hours: '', minutes: '', date: '',
    });
    const dateMode = draft.mode === 'date';
    const valid = sessionTimeCutoff(draft, Date.now()) !== null;
    const field = (key: 'date' | 'days' | 'hours' | 'minutes', label: string) => (
        <View key={key} style={{ flexGrow: 1, flexBasis: dateMode ? '100%' : '28%', gap: 6 }}>
            <Text style={{ color: theme.colors.text.secondary }}>{label}</Text>
            <TextInput
                testID={`session-time-${key}`}
                accessibilityLabel={label}
                keyboardType={dateMode ? 'default' : 'number-pad'}
                placeholder={dateMode ? t('sessionsList.reminders.datePlaceholder') : '0'}
                value={draft[key]}
                onChangeText={value => setDraft(current => ({ ...current, [key]: value }))}
                style={{
                    ...Typography.default(), color: theme.colors.text.primary, backgroundColor: theme.colors.input.background,
                    borderColor: theme.colors.border.default, borderWidth: 1, borderRadius: 12, padding: 12,
                }}
            />
        </View>
    );
    return (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 16 }}>
            <SelectionTiles<SessionTimeFilter['mode']>
                density="compact"
                testIdPrefix="session-time-mode"
                options={[
                    { id: 'duration', title: t('sessionsList.timeFilter.duration'), icon: 'clock' },
                    { id: 'date', title: t('sessionsList.timeFilter.date'), icon: 'calendar' },
                ]}
                value={draft.mode}
                onChange={mode => { if (mode) setDraft(current => ({ ...current, mode })); }}
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {dateMode ? field('date', t('sessionsList.timeFilter.date')) : <>
                    {field('days', t('automations.form.sentence.intervalUnits.days'))}
                    {field('hours', t('automations.form.sentence.intervalUnits.hours'))}
                    {field('minutes', t('automations.form.sentence.intervalUnits.minutes'))}
                </>}
            </View>
            {!valid && <Text style={{ color: theme.colors.text.secondary }}>
                {dateMode ? t('sessionsList.timeFilter.dateHint') : t('sessionsList.timeFilter.durationHint')}
            </Text>}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10 }}>
                <RoundButton testID="session-time-cancel" display="inverted" title={t('common.cancel')} onPress={props.onClose} />
                <RoundButton testID="session-time-ok" title={t('common.ok')} disabled={!valid} onPress={() => {
                    if (!valid) return;
                    props.onApply(draft);
                    props.onClose();
                }} />
            </View>
        </ScrollView>
    );
}
