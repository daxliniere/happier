import { describe, expect, it } from 'vitest';
import { resolveToolPermissionOutcome } from './resolveToolPermissionDecisionLabel';

const permission = (extra: Record<string, unknown>) => ({ permission: { id: 'p', status: 'approved', ...extra } }) as any;

describe('resolveToolPermissionOutcome', () => {
    it('labels only decisions the person made', () => {
        expect(resolveToolPermissionOutcome(permission({ status: 'approved', decidedBy: 'user' }))).toBe('granted');
        expect(resolveToolPermissionOutcome(permission({ status: 'denied', decidedBy: 'user' }))).toBe('denied');
        expect(resolveToolPermissionOutcome(permission({ status: 'denied', decision: 'abort', decidedBy: 'user' }))).toBe('denied');
    });

    it('never labels automatic decisions, undecided or cancelled requests, or older history', () => {
        expect(resolveToolPermissionOutcome(permission({ status: 'approved', decidedBy: 'automatic' }))).toBeNull();
        expect(resolveToolPermissionOutcome(permission({ status: 'denied', decidedBy: 'automatic' }))).toBeNull();
        expect(resolveToolPermissionOutcome(permission({ status: 'pending', decidedBy: 'user' }))).toBeNull();
        expect(resolveToolPermissionOutcome(permission({ status: 'canceled', decidedBy: 'user' }))).toBeNull();
        expect(resolveToolPermissionOutcome(permission({ status: 'approved' }))).toBeNull();
        expect(resolveToolPermissionOutcome({ permission: undefined } as any)).toBeNull();
    });
});
