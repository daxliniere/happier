import { describe, expect, it, vi } from 'vitest';

import { renderScreen } from '@/dev/testkit';
import { darkTheme, lightTheme } from '@/theme';
import { parseThemeColor, themeContrastRatio } from '@/theme/themeContrastMath';

import { TabBadge } from './TabBadge';

vi.mock('react-native-unistyles', async () => {
    const { createUnistylesMock } = await import('@/dev/testkit/mocks/unistyles');
    return createUnistylesMock({ theme: { dark: true, colors: darkTheme.colors } });
});

function flattenStyle(style: unknown): Record<string, unknown> {
    return Object.assign(
        {},
        ...[style].flat(Infinity).filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === 'object'),
    );
}

describe('TabBadge', () => {
    it('keeps the blue neutral count bubble readable in the dark theme', async () => {
        const screen = await renderScreen(
            <TabBadge variant="count" tone="neutral" value={2} testID="neutral-count-badge" />,
        );
        const badge = screen.findHostByTestId('neutral-count-badge');
        const count = screen.findAllByType('Text' as never).find((node) => String(node.props.children) === '2');

        expect(flattenStyle(badge?.props.style).backgroundColor).toBe(darkTheme.colors.accent.blue);
        expect(flattenStyle(count?.props.style).color).toBe(darkTheme.colors.button.primary.background);

        for (const theme of [lightTheme, darkTheme]) {
            expect(
                themeContrastRatio(
                    parseThemeColor(theme.colors.button.primary.background),
                    parseThemeColor(theme.colors.accent.blue),
                ),
            ).toBeGreaterThanOrEqual(4.5);
        }
    });
});
