import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';

import {
  clangClInvocation,
  findOnPath,
  xwinRoot,
} from './build-windows-service-launcher.mjs';

function makeXwinRoot() {
  const root = mkdtempSync(join(tmpdir(), 'xwin-test-'));
  for (const rel of [
    'crt/include',
    'crt/lib/x86_64',
    'sdk/include/ucrt',
    'sdk/include/um',
    'sdk/include/shared',
    'sdk/include/winrt',
    'sdk/lib/ucrt/x86_64',
    'sdk/lib/um/x86_64',
  ]) {
    mkdirSync(join(root, rel), { recursive: true });
  }
  return root;
}

test('xwinRoot resolves the populated cargo-xwin cache', () => {
  const root = makeXwinRoot();
  try {
    assert.equal(xwinRoot({ HAPPIER_XWIN_ROOT: root }, '/nonexistent-home'), root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('xwinRoot reports the missing cache entries', () => {
  const root = mkdtempSync(join(tmpdir(), 'xwin-empty-'));
  try {
    assert.throws(
      () => xwinRoot({ HAPPIER_XWIN_ROOT: root }, '/nonexistent-home'),
      /xwin CRT\/SDK cache is incomplete[\s\S]*cargo xwin cache xwin --xwin-arch x86_64/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('clangClInvocation targets x64 MSVC with the xwin CRT/SDK', () => {
  const root = makeXwinRoot();
  try {
    const invocation = clangClInvocation({
      xwin: root,
      sourcePath: '/repo/service-launcher.cpp',
      outputPath: '/repo/out/happier-service-launcher.exe',
      objectPath: '/repo/out/service-launcher.obj',
    });
    assert.equal(invocation.command, 'clang-cl');
    assert.ok(invocation.args.includes('-fuse-ld=lld-link'));
    assert.ok(invocation.args.includes('-MT'));
    assert.ok(invocation.args.includes('/imsvc'));
    for (const rel of ['crt/include', 'sdk/include/ucrt', 'sdk/include/um', 'sdk/include/shared', 'sdk/include/winrt']) {
      assert.ok(invocation.args.includes(join(root, rel)), `missing /imsvc for ${rel}`);
    }
    assert.ok(invocation.args.includes('/link'));
    assert.ok(invocation.args.includes('-SUBSYSTEM:WINDOWS'));
    assert.ok(invocation.args.includes('shell32.lib'));
    assert.ok(invocation.args.includes('pathcch.lib'));
    assert.ok(invocation.args.some((arg) => arg.startsWith('-OUT:')));
    assert.equal(invocation.env.LIB.split(';').length, 3);
    assert.ok(invocation.env.LIB.includes(join('crt', 'lib', 'x86_64')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('findOnPath resolves executables on PATH only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'path-test-'));
  try {
    writeFileSync(join(dir, 'clang-cl'), '#!/bin/sh\n');
    assert.equal(findOnPath('clang-cl', dir), join(dir, 'clang-cl'));
    assert.equal(findOnPath('clang-cl', `/nonexistent${delimiter}${dir}`), join(dir, 'clang-cl'));
    assert.equal(findOnPath('lld-link-missing', dir), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
