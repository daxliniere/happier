import { expect, test, type Page } from '@playwright/test';

import { upsertPlainAccountSettingsV2 } from '../../src/testkit/accountSettings';
import { createTestAuthMtls } from '../../src/testkit/auth';
import { registerMachineIdentity } from '../../src/testkit/machineIdentity';
import { repoRootDir } from '../../src/testkit/paths';
import { startServerLight } from '../../src/testkit/process/serverLight';
import { resolveUiWebBeforeAllTimeoutMs, startUiWeb } from '../../src/testkit/process/uiWeb';
import { createRunDirs } from '../../src/testkit/runDir';
import { appendBrowserDiagnostics, collectBrowserDiagnostics } from '../../src/testkit/uiE2e/browserDiagnostics';
import { startForwardedHeaderProxy } from '../../src/testkit/uiE2e/forwardedHeaderProxy';
import { gotoDomContentLoadedWithRetries, normalizeLoopbackBaseUrl } from '../../src/testkit/uiE2e/pageNavigation';
import { createPlainSession } from '../../src/testkit/uiE2e/sessionFoldersDrag';
import { waitForInitialAppUi } from '../../src/testkit/uiE2e/waitForInitialAppUi';

const run = createRunDirs({ runLabel: 'project-icon-upload' });
const machineId = 'project-icon-test-machine';
const identity = {
  email: `project-icons-${run.runId}@example.com`,
  issuer: 'happier-ui-e2e-project-icons',
  fingerprint: `project-icons-${run.runId}`,
};
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/ACha4f8EdAJjlemiTwAAAABJRU5ErkJggg==';
const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

async function openIconDialog(page: Page) {
  await page.getByTestId(/^session-list-project-header:/).first().hover();
  await page.getByTestId(/^session-workspace-menu-trigger:/).first().click();
  await page.getByTestId('dropdown-option-set-icon').click();
  await expect(page.getByTestId('project-icon-upload')).toBeEnabled();
}

async function selectIconFile(page: Page, mimeType: 'image/png' | 'image/gif', content: string) {
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByTestId('project-icon-upload').click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name: `icon.${mimeType.split('/')[1]}`, mimeType, buffer: Buffer.from(content, 'base64') });
}

test('uploads, replaces and clears the project icon across a session list reload', async ({ page }) => {
  test.setTimeout(resolveUiWebBeforeAllTimeoutMs(process.env) + 180_000);
  const testDir = run.testDir('workspace-icon');
  const diagnostics = collectBrowserDiagnostics({ page });
  const server = await startServerLight({
    testDir,
    dbProvider: 'sqlite',
    extraEnv: {
      HAPPIER_FEATURE_AUTH_LOGIN__KEY_CHALLENGE_ENABLED: '0',
      HAPPIER_FEATURE_E2EE__KEYLESS_ACCOUNTS_ENABLED: '1',
      HAPPIER_FEATURE_ENCRYPTION__STORAGE_POLICY: 'optional',
      HAPPIER_FEATURE_ENCRYPTION__DEFAULT_ACCOUNT_MODE: 'plain',
      HAPPIER_FEATURE_AUTH_MTLS__ENABLED: '1',
      HAPPIER_FEATURE_AUTH_MTLS__MODE: 'forwarded',
      HAPPIER_FEATURE_AUTH_MTLS__TRUST_FORWARDED_HEADERS: '1',
      HAPPIER_FEATURE_AUTH_MTLS__AUTO_PROVISION: '1',
      HAPPIER_FEATURE_AUTH_MTLS__IDENTITY_SOURCE: 'san_email',
      HAPPIER_FEATURE_AUTH_MTLS__ALLOWED_EMAIL_DOMAINS: 'example.com',
      HAPPIER_FEATURE_AUTH_MTLS__ALLOWED_ISSUERS: identity.issuer,
      HAPPIER_FEATURE_AUTH_MTLS__FORWARDED_EMAIL_HEADER: 'x-happier-client-cert-email',
      HAPPIER_FEATURE_AUTH_MTLS__FORWARDED_ISSUER_HEADER: 'x-happier-client-cert-issuer',
      HAPPIER_FEATURE_AUTH_MTLS__FORWARDED_FINGERPRINT_HEADER: 'x-happier-client-cert-sha256',
      HAPPIER_FEATURE_AUTH_UI__AUTO_REDIRECT_ENABLED: '1',
      HAPPIER_FEATURE_AUTH_UI__AUTO_REDIRECT_PROVIDER_ID: 'mtls',
    },
  });
  const proxy = await startForwardedHeaderProxy({
    targetBaseUrl: server.baseUrl,
    identityHeaders: {
      'x-happier-client-cert-email': identity.email,
      'x-happier-client-cert-issuer': identity.issuer,
      'x-happier-client-cert-sha256': identity.fingerprint,
    },
  });
  let ui: Awaited<ReturnType<typeof startUiWeb>> | undefined;
  try {
    const { token } = await createTestAuthMtls(server.baseUrl, identity);
    await upsertPlainAccountSettingsV2({
      baseUrl: server.baseUrl, token,
      settings: {
        sessionListActiveGroupingV1: 'project',
        sessionListInactiveGroupingV1: 'project',
        sessionListIdentityDisplay: 'workspaceIcon',
      },
    });
    await registerMachineIdentity({ baseUrl: server.baseUrl, token, machineId, metadata: 'project-icon-machine' });
    const sessionId = await createPlainSession({
      baseUrl: server.baseUrl, token, machineId, rootPath: repoRootDir(),
      title: 'Project icon fixture', tagPrefix: 'project-icon',
    });
    ui = await startUiWeb({
      testDir,
      env: {
        ...process.env,
        EXPO_PUBLIC_DEBUG: '1',
        EXPO_PUBLIC_HAPPIER_BUILD_FEATURES_DENY: 'app.analytics',
        EXPO_PUBLIC_HAPPY_SERVER_URL: proxy.baseUrl,
        EXPO_PUBLIC_HAPPY_STORAGE_SCOPE: `e2e-${run.runId}`,
      },
    });
    const url = `${normalizeLoopbackBaseUrl(ui.baseUrl)}/?happier_hmr=0`;
    const rowIcon = page.getByTestId(`session-list-workspace-icon-${sessionId}`);
    const headerIcon = page.getByTestId('session-list-workspace-favicon');
    const originalImage = headerIcon.locator(`img[src="data:image/png;base64,${png}"]`);
    const replacementImage = `img[src="data:image/gif;base64,${gif}"]`;
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoDomContentLoadedWithRetries(page, url, 300_000);
    await waitForInitialAppUi({ page, timeoutMs: 180_000 });
    await openIconDialog(page);
    await selectIconFile(page, 'image/png', png);
    await expect(page.getByTestId('project-icon-save')).toBeEnabled();
    await page.getByTestId('project-icon-save').click();
    await expect(headerIcon).toBeVisible();
    await expect(rowIcon).toBeVisible();

    await openIconDialog(page);
    await selectIconFile(page, 'image/gif', 'R0lGODlh');
    await expect(page.getByTestId('project-icon-error')).toBeVisible();
    await expect(page.getByTestId('project-icon-save')).toBeDisabled();
    await expect(page.getByTestId('project-icon-clear')).toBeEnabled();
    await page.getByTestId('project-icon-cancel').click();

    await openIconDialog(page);
    await selectIconFile(page, 'image/gif', gif);
    await expect(page.getByText('icon.gif', { exact: true })).toBeVisible();
    await page.getByTestId('project-icon-cancel').click();
    await expect(originalImage).toBeVisible();
    await expect(headerIcon.locator(replacementImage)).toHaveCount(0);

    await openIconDialog(page);
    await selectIconFile(page, 'image/gif', gif);
    await expect(page.getByText('icon.gif', { exact: true })).toBeVisible();
    await page.getByTestId('project-icon-save').click();
    await expect(headerIcon.locator(replacementImage)).toBeVisible();
    await expect(originalImage).toHaveCount(0);
    await gotoDomContentLoadedWithRetries(page, url, 300_000);
    await expect(rowIcon.locator(replacementImage)).toBeVisible();

    await openIconDialog(page);
    await page.getByTestId('project-icon-clear').click();
    await expect(headerIcon).toHaveCount(0);
    await expect(rowIcon).toHaveCount(0);
  } catch (error) {
    throw appendBrowserDiagnostics(error, diagnostics());
  } finally {
    await ui?.stop().catch(() => {});
    await proxy.stop().catch(() => {});
    await server.stop().catch(() => {});
  }
});
