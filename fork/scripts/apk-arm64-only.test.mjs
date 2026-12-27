import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'apk-arm64-only.sh');

function fixture(t, entries) {
  const root = mkdtempSync(join(tmpdir(), 'apk-arm64-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tools = join(root, 'sdk/build-tools/36.0.0');
  mkdirSync(tools, { recursive: true });
  // zipalign copies input to output (its last two arguments); apksigner accepts anything.
  writeFileSync(join(tools, 'zipalign'), '#!/bin/sh\nwhile [ $# -gt 2 ]; do shift; done\ncp "$1" "$2"\n');
  writeFileSync(join(tools, 'apksigner'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(tools, 'zipalign'), 0o755);
  chmodSync(join(tools, 'apksigner'), 0o755);
  const apk = join(root, 'in.apk');
  execFileSync('python3', ['-I', '-c', 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1],"w")\nfor n in sys.argv[2:]: z.writestr(n,"x")\nz.close()', apk, ...entries]);
  const out = join(root, 'out.apk');
  const run = () => spawnSync('bash', [script, apk, out, join(root, 'debug.keystore')], {
    encoding: 'utf8', env: { ...process.env, ANDROID_HOME: join(root, 'sdk') },
  });
  const names = () => execFileSync('unzip', ['-Z1', out], { encoding: 'utf8' }).trim().split('\n').sort();
  return { out, run, names };
}

test('keeps arm64 native code and everything else, drops the other ABIs', t => {
  const f = fixture(t, ['classes.dex', 'assets/app.config', 'lib/arm64-v8a/a.so',
    'lib/armeabi-v7a/a.so', 'lib/x86/a.so', 'lib/x86_64/a.so']);
  const result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(f.names(), ['assets/app.config', 'classes.dex', 'lib/arm64-v8a/a.so']);
});

test('refuses an APK with no arm64 native code', t => {
  const f = fixture(t, ['classes.dex', 'lib/x86/a.so']);
  assert.notEqual(f.run().status, 0);
  assert.ok(!existsSync(f.out));
});
