import { expect, test } from '@playwright/test';

import { startServerLight } from '../../src/testkit/process/serverLight';
import { startUiWeb } from '../../src/testkit/process/uiWeb';
import { createRunDirs } from '../../src/testkit/runDir';
import { appendBrowserDiagnostics, collectBrowserDiagnostics } from '../../src/testkit/uiE2e/browserDiagnostics';
import { ensureAccountReadyForConnect } from '../../src/testkit/uiE2e/ensureAccountReadyForConnect';
import { gotoDomContentLoadedWithRetries, normalizeLoopbackBaseUrl } from '../../src/testkit/uiE2e/pageNavigation';
import { waitForInitialAppUi } from '../../src/testkit/uiE2e/waitForInitialAppUi';

test('scrolls the provider list while holding a drag at the edge and drops into an interior slot', async ({ page }) => {
    test.setTimeout(540_000);
    const run = createRunDirs({ runLabel: 'ui-e2e' });
    const testDir = run.testDir('settings-provider-ordering');
    const server = await startServerLight({ testDir, dbProvider: 'sqlite' });
    try {
        const ui = await startUiWeb({
            testDir,
            env: {
                ...process.env,
                EXPO_PUBLIC_HAPPY_SERVER_URL: server.baseUrl,
                EXPO_PUBLIC_HAPPY_STORAGE_SCOPE: `e2e-provider-ordering-${run.runId}`,
            },
        });
        try {
            const diagnostics = collectBrowserDiagnostics({ page });
            try {
                const base = normalizeLoopbackBaseUrl(ui.baseUrl);
                await gotoDomContentLoadedWithRetries(page, `${base}/?happier_hmr=0`, 180_000);
                await waitForInitialAppUi({ page, timeoutMs: 180_000 });
                await ensureAccountReadyForConnect({ page, timeoutMs: 120_000 });
                await gotoDomContentLoadedWithRetries(page, `${base}/settings/providers?happier_hmr=0`, 90_000);

                const list = page.getByTestId('provider-settings-list');
                const handles = list.getByTestId(/^provider-order-handle:/);
                await expect.poll(() => handles.count()).toBeGreaterThan(8);
                const first = await handles.first().getAttribute('data-testid');
                const last = await handles.last().getAttribute('data-testid');
                if (!last) throw new Error('The last provider has no grip');

                const dragged = list.getByTestId(last);
                await dragged.scrollIntoViewIfNeeded();
                const initialOffset = await list.evaluate((node) => node.scrollTop);
                const grip = await dragged.boundingBox();
                const viewport = await list.boundingBox();
                if (!grip || !viewport) throw new Error('The provider grip or scroll viewport did not lay out');
                expect(initialOffset).toBeGreaterThan(100);

                const x = grip.x + grip.width / 2;
                await page.mouse.move(x, grip.y + grip.height / 2);
                await page.mouse.down();
                await page.mouse.move(x, viewport.y + 16, { steps: 12 });
                await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeLessThan(initialOffset - 100);
                await page.mouse.move(x, viewport.y + viewport.height / 2, { steps: 12 });
                await page.mouse.up();

                await expect.poll(() => handles.last().getAttribute('data-testid')).not.toBe(last);
                await expect(handles.first()).toHaveAttribute('data-testid', first ?? '');
            } catch (error) {
                throw appendBrowserDiagnostics(error, diagnostics());
            }
        } finally {
            await ui.stop();
        }
    } finally {
        await server.stop();
    }
});
