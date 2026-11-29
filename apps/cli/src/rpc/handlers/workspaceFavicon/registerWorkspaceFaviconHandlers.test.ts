import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RPC_METHODS, type WorkspaceFaviconResolveResponseV1 } from '@happier-dev/protocol';
import { afterEach, describe, expect, it } from 'vitest';

import type { RpcHandlerRegistrar } from '@/api/rpc/types';
import { registerWorkspaceFaviconHandlers } from './registerWorkspaceFaviconHandlers';

type Handler = (payload: unknown) => unknown | Promise<unknown>;

function createRegistrar(): { handlers: Map<string, Handler>; registrar: RpcHandlerRegistrar } {
  const handlers = new Map<string, Handler>();
  return {
    handlers,
    registrar: {
      registerHandler: <TRequest, TResponse>(method: string, handler: (payload: TRequest) => TResponse | Promise<TResponse>) => {
        handlers.set(method, (payload: unknown) => handler(payload as TRequest));
      },
    },
  };
}

describe('registerWorkspaceFaviconHandlers', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it('resolves the first supported favicon candidate inside the workspace', async () => {
    const root = mkdtempSync(join(tmpdir(), 'happier-workspace-favicon-'));
    tempDirs.push(root);
    mkdirSync(join(root, 'public'), { recursive: true });
    writeFileSync(join(root, 'public', 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" />');

    const { handlers, registrar } = createRegistrar();
    registerWorkspaceFaviconHandlers(registrar, {
      defaultDirectory: root,
      accessPolicy: { kind: 'restrictedRoots', roots: [root] },
    });

    const handler = handlers.get(RPC_METHODS.WORKSPACE_FAVICON_RESOLVE);
    if (!handler) throw new Error('expected workspace favicon handler');

    const response = await handler({ workspacePath: root }) as WorkspaceFaviconResolveResponseV1;

    expect(response).toMatchObject({
      success: true,
      found: true,
      relativePath: 'public/favicon.svg',
      mimeType: 'image/svg+xml',
    });
    if (response.success && response.found) {
      expect(Buffer.from(response.contentBase64, 'base64').toString('utf8')).toContain('<svg');
    }
  });

  it('uses relative icon links discovered in an index file without escaping the workspace', async () => {
    const root = mkdtempSync(join(tmpdir(), 'happier-workspace-favicon-'));
    tempDirs.push(root);
    mkdirSync(join(root, 'assets'), { recursive: true });
    writeFileSync(join(root, 'index.html'), '<link rel="icon" href="/assets/app-icon.png">');
    writeFileSync(join(root, 'assets', 'app-icon.png'), 'png');

    const { handlers, registrar } = createRegistrar();
    registerWorkspaceFaviconHandlers(registrar, {
      defaultDirectory: root,
      accessPolicy: { kind: 'restrictedRoots', roots: [root] },
    });

    const response = await handlers.get(RPC_METHODS.WORKSPACE_FAVICON_RESOLVE)?.({ workspacePath: root }) as WorkspaceFaviconResolveResponseV1;

    expect(response).toMatchObject({
      success: true,
      found: true,
      relativePath: 'assets/app-icon.png',
      mimeType: 'image/png',
    });
  });

  it('resolves only the requested workspace icon when a custom path is supplied', async () => {
    const root = mkdtempSync(join(tmpdir(), 'happier-workspace-favicon-'));
    tempDirs.push(root);
    writeFileSync(join(root, 'favicon.svg'), '<svg />');
    writeFileSync(join(root, 'project.svg'), '<svg />');
    const { handlers, registrar } = createRegistrar();
    registerWorkspaceFaviconHandlers(registrar, {
      defaultDirectory: root,
      accessPolicy: { kind: 'restrictedRoots', roots: [root] },
    });
    const handler = handlers.get(RPC_METHODS.WORKSPACE_FAVICON_RESOLVE)!;

    await expect(handler({ workspacePath: root, relativePath: 'project.svg' })).resolves.toMatchObject({
      success: true, found: true, relativePath: 'project.svg',
    });
    await expect(handler({ workspacePath: root, relativePath: '../project.svg' })).resolves.toEqual({
      success: true, found: false,
    });
  });

  it('does not follow symlinks that leave the workspace, for custom and detected icons', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'happier-workspace-favicon-'));
    tempDirs.push(parent);
    const root = join(parent, 'app');
    mkdirSync(join(root, 'icons'), { recursive: true });
    mkdirSync(join(parent, 'other'), { recursive: true });
    writeFileSync(join(parent, 'other', 'secret.png'), 'secret');
    symlinkSync(join(parent, 'other', 'secret.png'), join(root, 'icons', 'private.png'));
    symlinkSync(join(parent, 'other', 'secret.png'), join(root, 'favicon.png'));
    const { handlers, registrar } = createRegistrar();
    registerWorkspaceFaviconHandlers(registrar, {
      defaultDirectory: parent,
      accessPolicy: { kind: 'restrictedRoots', roots: [parent] },
    });
    const handler = handlers.get(RPC_METHODS.WORKSPACE_FAVICON_RESOLVE)!;

    await expect(handler({ workspacePath: root, relativePath: 'icons/private.png' })).resolves.toEqual({ success: true, found: false });
    await expect(handler({ workspacePath: root })).resolves.toEqual({ success: true, found: false });
  });

  it('still serves symlinks that stay inside the workspace and symlinked workspace roots', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'happier-workspace-favicon-'));
    tempDirs.push(parent);
    const root = join(parent, 'app');
    mkdirSync(join(root, 'assets'), { recursive: true });
    writeFileSync(join(root, 'assets', 'real.svg'), '<svg />');
    symlinkSync(join(root, 'assets', 'real.svg'), join(root, 'alias.svg'));
    symlinkSync(root, join(parent, 'link-to-app'));
    const { handlers, registrar } = createRegistrar();
    registerWorkspaceFaviconHandlers(registrar, {
      defaultDirectory: parent,
      accessPolicy: { kind: 'restrictedRoots', roots: [parent] },
    });
    const handler = handlers.get(RPC_METHODS.WORKSPACE_FAVICON_RESOLVE)!;

    await expect(handler({ workspacePath: root, relativePath: 'alias.svg' })).resolves.toMatchObject({ success: true, found: true, relativePath: 'alias.svg' });
    await expect(handler({ workspacePath: join(parent, 'link-to-app'), relativePath: 'assets/real.svg' })).resolves.toMatchObject({ success: true, found: true });
  });

  it('finds icons declared by nested package roots in monorepo workspaces', async () => {
    const root = mkdtempSync(join(tmpdir(), 'happier-workspace-favicon-'));
    tempDirs.push(root);
    mkdirSync(join(root, 'apps', 'ui', 'src'), { recursive: true });
    mkdirSync(join(root, 'apps', 'ui', 'public'), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ workspaces: ['apps/*'] }));
    writeFileSync(join(root, 'apps', 'ui', 'package.json'), JSON.stringify({ name: 'ui' }));
    writeFileSync(join(root, 'apps', 'ui', 'src', 'root.tsx'), "export const links = () => [{ rel: 'icon', href: '/logo.png' }];");
    writeFileSync(join(root, 'apps', 'ui', 'public', 'logo.png'), 'png');

    const { handlers, registrar } = createRegistrar();
    registerWorkspaceFaviconHandlers(registrar, {
      defaultDirectory: root,
      accessPolicy: { kind: 'restrictedRoots', roots: [root] },
    });

    const response = await handlers.get(RPC_METHODS.WORKSPACE_FAVICON_RESOLVE)?.({ workspacePath: root }) as WorkspaceFaviconResolveResponseV1;

    expect(response).toMatchObject({
      success: true,
      found: true,
      relativePath: 'apps/ui/public/logo.png',
      mimeType: 'image/png',
    });
  });

  it('finds a later object icon declaration regardless of property order', async () => {
    const root = mkdtempSync(join(tmpdir(), 'happier-workspace-favicon-'));
    tempDirs.push(root);
    mkdirSync(join(root, 'assets'), { recursive: true });
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'src', 'root.tsx'),
      "export const links = () => [{ rel: 'icon' }, { href: '/assets/reversed.png', rel: 'shortcut icon' }];",
    );
    writeFileSync(join(root, 'assets', 'reversed.png'), 'png');

    const { handlers, registrar } = createRegistrar();
    registerWorkspaceFaviconHandlers(registrar, {
      defaultDirectory: root,
      accessPolicy: { kind: 'restrictedRoots', roots: [root] },
    });

    const response = await handlers.get(RPC_METHODS.WORKSPACE_FAVICON_RESOLVE)?.({ workspacePath: root }) as WorkspaceFaviconResolveResponseV1;

    expect(response).toMatchObject({
      success: true,
      found: true,
      relativePath: 'assets/reversed.png',
      mimeType: 'image/png',
    });
  });

  it('returns missing for workspaces without a supported icon and fails closed for disallowed roots', async () => {
    const allowedRoot = mkdtempSync(join(tmpdir(), 'happier-workspace-favicon-'));
    const outsideRoot = mkdtempSync(join(tmpdir(), 'happier-workspace-favicon-outside-'));
    tempDirs.push(allowedRoot, outsideRoot);

    const { handlers, registrar } = createRegistrar();
    registerWorkspaceFaviconHandlers(registrar, {
      defaultDirectory: allowedRoot,
      accessPolicy: { kind: 'restrictedRoots', roots: [allowedRoot] },
    });

    expect(await handlers.get(RPC_METHODS.WORKSPACE_FAVICON_RESOLVE)?.({ workspacePath: allowedRoot })).toEqual({
      success: true,
      found: false,
    });

    expect(await handlers.get(RPC_METHODS.WORKSPACE_FAVICON_RESOLVE)?.({ workspacePath: outsideRoot })).toMatchObject({
      success: false,
      errorCode: 'INVALID_WORKSPACE_PATH',
    });
  });
});
