import { t } from '@/text';

import {
    getSettingsStackScreenDefinitions,
    resolveSettingsBreadcrumbs,
    type SettingsRouteParams,
} from './settingsRouteRegistry';

/** "Settings>Menu>Submenu" for a Settings route, using the same trail as the page header; otherwise null. */
export function getSettingsDocumentPath(segments: readonly string[], params: SettingsRouteParams): string | null {
    if (segments[0] !== '(app)' || segments[1] !== 'settings') return null;
    const scope = segments[2] === 'prompts' ? 'prompts' : 'settings';
    const path = segments.slice(scope === 'prompts' ? 3 : 2).join('/') || 'index';
    const definition = getSettingsStackScreenDefinitions(t, scope)
        .find((entry) => entry.name === path || entry.name === `${path}/index`);
    if (!definition?.breadcrumbs) return t('settings.title');
    return resolveSettingsBreadcrumbs(definition.breadcrumbs, params).map((crumb) => crumb.title).join('>');
}
