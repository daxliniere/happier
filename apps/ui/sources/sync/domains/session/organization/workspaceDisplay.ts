import type { SessionOrganizationContentEnvelope, SessionOrganizationLabel } from '@happier-dev/protocol';
import { parseSessionAppearanceColor, readSessionAppearanceColorFromDisplay, type SessionAppearanceColor } from './appearanceColor';
import { buildSessionOrganizationLabelKey } from './keys';
import { readUploadedWorkspaceIconUri } from './workspaceIconUpload';

export type WorkspaceDisplay = Readonly<{ label: string | null; color: SessionAppearanceColor | null; iconPath: string | null; iconUri: string | null }>;
export type WorkspaceDisplayPatch = Partial<WorkspaceDisplay>;
export type WorkspaceIconPatch = Pick<WorkspaceDisplay, 'iconPath' | 'iconUri'>;
const EMPTY_WORKSPACE_DISPLAY: WorkspaceDisplay = Object.freeze({ label: null, color: null, iconPath: null, iconUri: null });

/** One exact-Home lookup for headers, session rows and inbox. Never falls back to the active Home. */
export function resolveServerWorkspaceDisplay(
    labelsByLabelKey: Readonly<Record<string, SessionOrganizationLabel>> | undefined,
    serverId: string | null | undefined,
    workspaceKey: string | null | undefined,
): WorkspaceDisplay {
    if (!serverId?.trim() || !workspaceKey?.trim()) return EMPTY_WORKSPACE_DISPLAY;
    const label = labelsByLabelKey?.[buildSessionOrganizationLabelKey({ serverId, labelKind: 'workspace', scopeKey: workspaceKey })];
    return label && label.archivedAt == null ? readWorkspaceDisplay(label.display) : EMPTY_WORKSPACE_DISPLAY;
}

export function readWorkspaceDisplay(display: SessionOrganizationContentEnvelope | null | undefined): WorkspaceDisplay {
    const value = display?.t === 'plain' && display.v && typeof display.v === 'object' && !Array.isArray(display.v)
        ? display.v as Record<string, unknown> : {};
    return {
        label: typeof value.label === 'string' ? value.label.trim() || null : null,
        color: readSessionAppearanceColorFromDisplay(display),
        iconPath: typeof value.iconPath === 'string' ? value.iconPath.trim() || null : null,
        iconUri: readUploadedWorkspaceIconUri(value.iconUri),
    };
}

/** Patch only the requested fields. An empty display means the workspace label row can be deleted. */
export function mergeWorkspaceDisplay(display: SessionOrganizationContentEnvelope | null | undefined, patch: WorkspaceDisplayPatch): SessionOrganizationContentEnvelope | null {
    if (display?.t === 'encrypted') throw new Error('Workspace display must be opened before editing');
    const current = readWorkspaceDisplay(display);
    const label = patch.label === undefined ? current.label : patch.label?.trim() || null;
    const color = patch.color === undefined ? current.color : parseSessionAppearanceColor(patch.color);
    const iconPath = patch.iconPath === undefined ? current.iconPath : patch.iconPath?.trim() || null;
    const iconUri = patch.iconUri === undefined ? current.iconUri : readUploadedWorkspaceIconUri(patch.iconUri);
    const value = display?.t === 'plain' && display.v && typeof display.v === 'object' && !Array.isArray(display.v)
        ? { ...display.v } as Record<string, unknown> : {};
    delete value.label;
    delete value.color;
    delete value.iconPath;
    delete value.iconUri;
    const next = {
        ...value,
        ...(label ? { label } : {}),
        ...(color ? { color } : {}),
        ...(iconPath ? { iconPath } : {}),
        ...(iconUri ? { iconUri } : {}),
    };
    return Object.keys(next).length === 0 ? null : { t: 'plain', v: next };
}
