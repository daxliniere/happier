import * as React from 'react';
import { Modal } from '@/modal';
import type { SessionProjectAssignment } from '@/sync/domains/session/organization/projectAssignment';
import { t } from '@/text';
import { SessionProjectMoveSheet, type SessionProjectMoveTarget } from './SessionProjectMoveSheet';

export function useSessionProjectMoveSheet() {
    const openProjectMoveSheet = React.useCallback(({ targets, canRestore, currentProjectPath }: Readonly<{
        targets: readonly SessionProjectMoveTarget[];
        canRestore: boolean;
        currentProjectPath?: string;
    }>) => (
        new Promise<SessionProjectAssignment | null | undefined>((resolve) => {
            let settled = false;
            let modalId: string | null = null;
            const settle = (project: SessionProjectAssignment | null | undefined) => {
                if (settled) return;
                settled = true;
                if (modalId) Modal.hide(modalId);
                resolve(project);
            };
            const currentProject = targets.find((target) => target.disabled)?.title ?? currentProjectPath ?? null;
            modalId = Modal.show({
                component: SessionProjectMoveSheet,
                chrome: {
                    kind: 'card',
                    title: t('sessionsList.moveToProject'),
                    subtitle: t('sessionsList.projectMoveCurrent', { project: currentProject }),
                },
                closeOnBackdrop: true,
                onRequestClose: () => settle(undefined),
                props: { targets, canRestore, onSelect: settle, onCancel: () => settle(undefined) },
            });
        })
    ), []);
    return { openProjectMoveSheet };
}
