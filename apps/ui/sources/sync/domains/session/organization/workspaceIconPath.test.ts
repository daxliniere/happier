import { describe, expect, it } from 'vitest';

import { normalizeWorkspaceIconPathInput } from './workspaceIconPath';

describe('normalizeWorkspaceIconPathInput', () => {
    it('accepts supported image paths relative to the workspace', () => {
        expect(normalizeWorkspaceIconPathInput(' assets/logo.PNG ')).toBe('assets/logo.PNG');
        expect(normalizeWorkspaceIconPathInput('./assets/icon.svg')).toBe('assets/icon.svg');
        expect(normalizeWorkspaceIconPathInput('assets\\icon.webp')).toBe('assets/icon.webp');
    });

    it('rejects absolute, escaping, and non-image paths', () => {
        expect(normalizeWorkspaceIconPathInput('/tmp/icon.png')).toBeNull();
        expect(normalizeWorkspaceIconPathInput('C:/tmp/icon.png')).toBeNull();
        expect(normalizeWorkspaceIconPathInput('../icon.png')).toBeNull();
        expect(normalizeWorkspaceIconPathInput('assets/../icon.png')).toBeNull();
        expect(normalizeWorkspaceIconPathInput('assets//icon.png')).toBeNull();
        expect(normalizeWorkspaceIconPathInput('assets/icon.txt')).toBeNull();
        expect(normalizeWorkspaceIconPathInput('assets/icon')).toBeNull();
    });
});
