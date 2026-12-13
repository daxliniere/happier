import * as React from 'react';
import { describe, expect, it } from 'vitest';

import { renderScreen } from '@/dev/testkit';

import { ConnectionStatusLogo } from './ConnectionStatusLogo';

describe('ConnectionStatusLogo', () => {
    it('tints a connected logo with the owner-chosen green', async () => {
        const screen = await renderScreen(<ConnectionStatusLogo tone="positive" />);
        const tints = screen.tree.root.findAll((node) => typeof node.props.tintColor === 'string')
            .map((node) => node.props.tintColor);

        expect(tints).toContain('#2FCC4F');
    });
});
