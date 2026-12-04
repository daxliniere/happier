const WORKSPACE_ICON_EXTENSIONS = new Set(['.gif', '.ico', '.jpeg', '.jpg', '.png', '.svg', '.webp']);

/** Normalize a person-entered workspace icon path to the RPC's workspace-relative form. */
export function normalizeWorkspaceIconPathInput(raw: string): string | null {
    const trimmed = raw.trim().replaceAll('\\', '/');
    if (!trimmed || trimmed.includes('\0')) return null;
    if (/^(?:\/|[a-z]:)/i.test(trimmed)) return null;
    const withoutDotPrefix = trimmed.replace(/^(?:\.\/)+/, '');
    if (!withoutDotPrefix || withoutDotPrefix.split('/').some((segment) => !segment || segment === '.' || segment === '..')) return null;
    const extension = withoutDotPrefix.includes('.')
        ? withoutDotPrefix.slice(withoutDotPrefix.lastIndexOf('.')).toLowerCase()
        : '';
    return WORKSPACE_ICON_EXTENSIONS.has(extension) ? withoutDotPrefix : null;
}
