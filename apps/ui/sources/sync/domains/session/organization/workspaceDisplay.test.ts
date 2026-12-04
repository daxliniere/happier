import { describe, expect, it } from 'vitest';

import { mergeWorkspaceDisplay, readWorkspaceDisplay } from './workspaceDisplay';

describe('workspace icon uploads', () => {
    it('replaces and clears a project icon without losing the name or colour', () => {
        const oldDisplay = mergeWorkspaceDisplay(null, {
            label: 'My project',
            color: { kind: 'accent', key: 'blue' },
            iconPath: 'assets/logo.svg',
        });
        const firstUpload = mergeWorkspaceDisplay(oldDisplay, { iconPath: null, iconUri: 'data:image/png;base64,iVBORw0KGgo=' });
        const nextUpload = mergeWorkspaceDisplay(firstUpload, { iconPath: null, iconUri: 'data:image/gif;base64,R0lGODlh' });
        expect(readWorkspaceDisplay(nextUpload)).toMatchObject({
            label: 'My project',
            color: { kind: 'accent', key: 'blue' },
            iconPath: null,
            iconUri: 'data:image/gif;base64,R0lGODlh',
        });
        const cleared = mergeWorkspaceDisplay(nextUpload, { iconPath: null, iconUri: null });
        expect(cleared).toEqual({
            t: 'plain',
            v: { label: 'My project', color: { kind: 'accent', key: 'blue' } },
        });
    });
});
