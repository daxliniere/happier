import { expect, test } from '@playwright/test';

import { startServerLight } from '../../src/testkit/process/serverLight';
import { startUiWeb } from '../../src/testkit/process/uiWeb';
import { createRunDirs } from '../../src/testkit/runDir';
import { appendBrowserDiagnostics, collectBrowserDiagnostics } from '../../src/testkit/uiE2e/browserDiagnostics';
import { ensureAccountReadyForConnect } from '../../src/testkit/uiE2e/ensureAccountReadyForConnect';
import { gotoDomContentLoadedWithRetries, normalizeLoopbackBaseUrl } from '../../src/testkit/uiE2e/pageNavigation';
import { waitForInitialAppUi } from '../../src/testkit/uiE2e/waitForInitialAppUi';

test('keeps model order and visibility after reopening Settings', async ({ page }) => {
    test.setTimeout(540_000);
    const run = createRunDirs({ runLabel: 'ui-e2e' });
    const testDir = run.testDir('settings-model-visibility');
    const server = await startServerLight({ testDir, dbProvider: 'sqlite' });
    try {
        const ui = await startUiWeb({
            testDir,
            env: {
                ...process.env,
                EXPO_PUBLIC_HAPPY_SERVER_URL: server.baseUrl,
                EXPO_PUBLIC_HAPPY_STORAGE_SCOPE: `e2e-model-visibility-${run.runId}`,
            },
        });
        try {
            const diagnostics = collectBrowserDiagnostics({ page });
            try {
                const base = normalizeLoopbackBaseUrl(ui.baseUrl);
                await gotoDomContentLoadedWithRetries(page, `${base}/?happier_hmr=0`, 180_000);
                await waitForInitialAppUi({ page, timeoutMs: 180_000 });
                await ensureAccountReadyForConnect({ page, timeoutMs: 120_000 });

                const openGeminiModels = async () => {
                    await gotoDomContentLoadedWithRetries(page, `${base}/settings/providers/gemini?happier_hmr=0`, 90_000);
                    await page.getByTestId('settings-model-visibility').click();
                };
                const model = page.getByTestId('model-visibility-switch:gemini-2.5-pro');
                const proHandle = page.getByTestId('model-order-handle:gemini-2.5-pro');
                const flashHandle = page.getByTestId('model-order-handle:gemini-2.5-flash');
                const getHandleOrder = () => proHandle.or(flashHandle).evaluateAll(
                    (handles) => handles.map((handle) => ({
                        id: handle.getAttribute('data-testid'),
                        top: handle.getBoundingClientRect().top,
                    })).sort((left, right) => left.top - right.top).map(({ id }) => id),
                );

                await openGeminiModels();
                await expect.poll(getHandleOrder).toEqual([
                    'model-order-handle:gemini-2.5-pro', 'model-order-handle:gemini-2.5-flash',
                ]);
                await flashHandle.scrollIntoViewIfNeeded();
                const pro = await proHandle.boundingBox();
                const flash = await flashHandle.boundingBox();
                if (!pro || !flash) throw new Error('Expected both model grips to be visible');
                await page.mouse.move(flash.x + flash.width / 2, flash.y + flash.height / 2);
                await page.mouse.down();
                await page.mouse.move(pro.x + pro.width / 2, pro.y + pro.height / 3, { steps: 12 });
                await page.mouse.up();
                const reordered = ['model-order-handle:gemini-2.5-flash', 'model-order-handle:gemini-2.5-pro'];
                await expect.poll(getHandleOrder).toEqual(reordered);
                await expect(model).toHaveAttribute('aria-checked', 'true');
                await model.click();
                await expect(model).toHaveAttribute('aria-checked', 'false');

                await openGeminiModels();
                await expect.poll(getHandleOrder).toEqual(reordered);
                await expect(model).toHaveAttribute('aria-checked', 'false');
                await model.click();
                await expect(model).toHaveAttribute('aria-checked', 'true');

                await model.click();
                await expect(model).toHaveAttribute('aria-checked', 'false');
                const showAll = page.getByTestId('model-visibility-show-all');
                await expect(showAll).toBeEnabled();
                await showAll.click();
                await expect(model).toHaveAttribute('aria-checked', 'true');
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
