import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const source = resolve(repoRoot, 'packages/cli-common/native/windows/service-launcher.cpp');
const output = resolve(repoRoot, 'packages/cli-common/native/windows/bin/windows-x64/happier-service-launcher.exe');
const object = resolve(dirname(output), 'service-launcher.obj');

const INCLUDE_DIRS = ['ucrt', 'um', 'shared', 'winrt'];
const LIB_DIRS = [
  join('crt', 'lib', 'x86_64'),
  join('sdk', 'lib', 'ucrt', 'x86_64'),
  join('sdk', 'lib', 'um', 'x86_64'),
];

export function findOnPath(command, pathEnv = process.env.PATH ?? '') {
  for (const dir of String(pathEnv).split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, command);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function xwinRoot(env = process.env, homeDir = homedir()) {
  const root = resolve(env.HAPPIER_XWIN_ROOT ?? join(homeDir, '.cache', 'cargo-xwin', 'xwin'));
  const missing = [
    join('crt', 'include'),
    ...INCLUDE_DIRS.map((dir) => join('sdk', 'include', dir)),
    ...LIB_DIRS,
  ].filter((rel) => !existsSync(join(root, rel)));
  if (missing.length > 0) {
    throw new Error(
      `[windows-service-launcher] xwin CRT/SDK cache is incomplete at ${root} `
      + `(missing: ${missing.join(', ')}). Run \`cargo xwin cache xwin --xwin-arch x86_64\` `
      + 'or set HAPPIER_XWIN_ROOT to a populated cache.',
    );
  }
  return root;
}

export function clangClInvocation({ xwin, sourcePath = source, outputPath = output, objectPath = object }) {
  const includeArgs = [
    join(xwin, 'crt', 'include'),
    ...INCLUDE_DIRS.map((dir) => join(xwin, 'sdk', 'include', dir)),
  ].flatMap((dir) => ['/imsvc', dir]);
  return {
    command: 'clang-cl',
    args: [
      '-nologo',
      '-std:c++20',
      '-O2',
      '-MT',
      '-Brepro',
      '-D_ALLOW_COMPILER_AND_STL_VERSION_MISMATCH',
      '-fuse-ld=lld-link',
      ...includeArgs,
      `-Fo${objectPath}`,
      sourcePath,
      '/link',
      '-SUBSYSTEM:WINDOWS',
      "-MANIFESTUAC:level='asInvoker' uiAccess='false'",
      'shell32.lib',
      'pathcch.lib',
      `-OUT:${outputPath}`,
    ],
    env: { LIB: LIB_DIRS.map((rel) => join(xwin, rel)).join(';') },
  };
}

function runClangCl(xwin) {
  if (!findOnPath('clang-cl')) {
    throw new Error(
      '[windows-service-launcher] clang-cl is required for the Linux cross build; '
      + 'install LLVM/Clang (with lld) and ensure clang-cl and lld-link are on PATH.',
    );
  }
  if (!findOnPath('lld-link')) {
    throw new Error(
      '[windows-service-launcher] lld-link is required for the Linux cross build; '
      + 'install LLVM/lld and ensure lld-link is on PATH.',
    );
  }
  const invocation = clangClInvocation({ xwin });
  return spawnSync(invocation.command, invocation.args, {
    cwd: repoRoot,
    stdio: 'inherit',
    env: { ...process.env, ...invocation.env },
  });
}

function runMsvc() {
  return spawnSync('cl.exe', [
    '/nologo',
    '/std:c++20',
    '/O2',
    '/MT',
    '/Brepro',
    `/Fo:${object}`,
    source,
    '/link',
    '/SUBSYSTEM:WINDOWS',
    "/MANIFESTUAC:level='asInvoker' uiAccess='false'",
    'shell32.lib',
    'pathcch.lib',
    `/OUT:${output}`,
  ], { cwd: repoRoot, stdio: 'inherit', windowsHide: true });
}

export function buildWindowsServiceLauncher() {
  mkdirSync(dirname(output), { recursive: true });
  rmSync(output, { force: true });
  rmSync(object, { force: true });

  let result;
  if (process.platform === 'win32') {
    result = runMsvc();
  } else if (process.platform === 'linux') {
    result = runClangCl(xwinRoot());
  } else {
    throw new Error(`[windows-service-launcher] unsupported host platform: ${process.platform}`);
  }

  rmSync(object, { force: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  const bytes = readFileSync(output);
  const peOffset = bytes.readUInt32LE(0x3c);
  if (
    bytes.readUInt16LE(0) !== 0x5a4d
    || bytes.readUInt32LE(peOffset) !== 0x00004550
    || bytes.readUInt16LE(peOffset + 4) !== 0x8664
    || bytes.readUInt16LE(peOffset + 24) !== 0x20b
    || bytes.readUInt16LE(peOffset + 24 + 68) !== 2
    || !bytes.includes(Buffer.from('HAPPIER_SERVICE_LAUNCHER_V1', 'ascii'))
  ) {
    throw new Error('[windows-service-launcher] compiler output is not the expected x64 PE32+ GUI launcher');
  }
  console.log(`[windows-service-launcher] built ${output}`);
}

const isEntrypoint = (() => {
  const arg = typeof process.argv?.[1] === 'string' ? process.argv[1] : '';
  if (!arg) return false;
  return arg.endsWith('/scripts/pipeline/release/build-windows-service-launcher.mjs')
    || arg.endsWith('\\scripts\\pipeline\\release\\build-windows-service-launcher.mjs');
})();

if (isEntrypoint) {
  buildWindowsServiceLauncher();
}
