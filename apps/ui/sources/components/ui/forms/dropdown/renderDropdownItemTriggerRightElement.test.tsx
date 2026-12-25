import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderScreen } from '@/dev/testkit';

vi.mock('react-native', async () => {
    const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
    return createReactNativeWebMock();
});
vi.mock('@/components/ui/text/Text', () => ({ Text: 'Text' }));
vi.mock('@/components/ui/icons/Icon', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/components/ui/icons/Icon')>()),
    Icon: 'Icon',
}));

async function renderOrder(chevronPlacement?: 'start' | 'end'): Promise<string[]> {
    const { renderDropdownItemTriggerRightElement } = await import('./renderDropdownItemTriggerRightElement');
    const screen = await renderScreen(<>{renderDropdownItemTriggerRightElement({
        detail: 'Premium Dark',
        open: false,
        detailColor: '#111',
        chevronColor: '#222',
        chevronPlacement,
    })}</>);
    return screen.tree.root
        .findAll((node) => (node.type as unknown) === 'Text' || (node.type as unknown) === 'Icon')
        .map((node) => String(node.type));
}

describe('renderDropdownItemTriggerRightElement', () => {
    it('keeps the chevron after the detail by default', async () => {
        expect(await renderOrder()).toEqual(['Text', 'Icon']);
    });

    it('puts the chevron before the detail when placed at the start', async () => {
        expect(await renderOrder('start')).toEqual(['Icon', 'Text']);
    });
});
