import * as React from 'react';
import { Image } from 'expo-image';
import { SelectionList, type SelectionListStep } from '@/components/ui/selectionList';
import { t } from '@/text';
import { useSetting } from '@/sync/domains/state/storage';
import { resolveWorkspaceFavicon } from '@/sync/ops/workspaceFavicon';
import type { SessionProjectAssignment } from '@/sync/domains/session/organization/projectAssignment';

export type SessionProjectMoveTarget = SessionProjectAssignment & Readonly<{
    id: string;
    title: string;
    subtitle: string;
    disabled: boolean;
    /** Where the project's icon comes from, when it can have one. */
    serverId?: string;
    iconPath?: string | null;
    iconUri?: string | null;
}>;

export type SessionProjectMoveSheetProps = Readonly<{
    targets: readonly SessionProjectMoveTarget[];
    canRestore: boolean;
    onSelect: (project: SessionProjectAssignment | null) => void;
    onCancel: () => void;
}>;

const ICON_SIZE = 28;

export function SessionProjectMoveSheet(props: SessionProjectMoveSheetProps): React.ReactElement {
    const faviconsEnabled = useSetting('workspaceFaviconsEnabled') !== false;
    const [detectedIcons, setDetectedIcons] = React.useState<Readonly<Record<string, string>>>({});
    // Uploaded icons are already in hand; the rest are resolved from each project's machine. A project
    // with no icon gets no slot at all.
    React.useEffect(() => {
        let cancelled = false;
        setDetectedIcons({});
        if (!faviconsEnabled) return undefined;
        for (const target of props.targets) {
            if (target.iconUri) continue;
            void resolveWorkspaceFavicon({
                serverId: target.serverId,
                machineId: target.machineId,
                workspacePath: target.rootPath,
                ...(target.iconPath ? { relativePath: target.iconPath } : {}),
            }).then((result) => {
                if (!cancelled && result.status === 'found') setDetectedIcons((current) => ({ ...current, [target.id]: result.uri }));
            }, () => {});
        }
        return () => { cancelled = true; };
    }, [faviconsEnabled, props.targets]);

    const step = React.useMemo<SelectionListStep>(() => ({
        id: 'projects',
        title: t('sessionsList.moveToProject'),
        inputPlaceholder: t('sessionsList.projectMoveSearch'),
        emptyStateLabel: t('sessionsList.moveSheetEmpty'),
        sections: [{
            kind: 'static', id: 'destinations', title: t('sessionsList.projectMoveVisualOnly'),
            options: [
                ...(props.canRestore ? [{ id: 'automatic', label: t('sessionsList.projectMoveRestore') }] : []),
                ...props.targets.map((target) => {
                    const uri = target.iconUri ?? detectedIcons[target.id] ?? null;
                    return {
                        id: target.id, label: target.title, subtitle: target.subtitle, disabled: target.disabled,
                        ...(uri ? {
                            icon: <Image testID={`project-move-icon:${target.id}`} source={{ uri }} style={{ width: ICON_SIZE, height: ICON_SIZE, borderRadius: 6 }} contentFit="cover" accessibilityIgnoresInvertColors />,
                        } : {}),
                    };
                }),
            ],
        }],
    }), [detectedIcons, props.canRestore, props.targets]);
    return <SelectionList rootStep={step} onSelect={(id) => {
        if (id === 'automatic' && props.canRestore) props.onSelect(null);
        else {
            const target = props.targets.find((candidate) => candidate.id === id);
            if (target && !target.disabled) props.onSelect({ machineId: target.machineId, rootPath: target.rootPath });
        }
    }} onRequestClose={props.onCancel} keyboardHintsEnabled={false} focusFirstOption={false} captureDialogTypingOnWeb disableTransitions testID="session-project-move-sheet" />;
}
