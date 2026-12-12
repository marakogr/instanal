// Stages the browser collector for the packaged desktop app.
//
// The installed app cannot rely on a developer checkout, a system Node.js or
// `desktop/ui/node_modules`. This script copies a self-contained Node runtime,
// the collector modules and the Playwright packages into `src-tauri/resources`,
// which Tauri bundles with the installer.
//
// Run from `desktop/` (the Tauri beforeBuildCommand does this automatically).

import { spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'src-tauri', 'resources');
const COLLECTOR = path.join(ROOT, 'collector');
const UI_MODULES = path.join(ROOT, 'ui', 'node_modules');

function fail(message) {
  console.error(`stage-collector: ${message}`);
  process.exit(1);
}

if (!existsSync(path.join(UI_MODULES, 'playwright'))) {
  fail('playwright is missing; run npm --prefix ui ci first');
}

await rm(OUT, { recursive: true, force: true });
await mkdir(path.join(OUT, 'collector'), { recursive: true });
await mkdir(path.join(OUT, 'node'), { recursive: true });
await mkdir(path.join(OUT, 'ui', 'node_modules'), { recursive: true });

for (const name of await readdir(COLLECTOR)) {
  if (name.endsWith('.mjs') && !name.endsWith('.test.mjs')) {
    await cp(path.join(COLLECTOR, name), path.join(OUT, 'collector', name));
  }
}

const nodeName = process.platform === 'win32' ? 'node.exe' : 'node';
const nodePath = path.join(OUT, 'node', nodeName);
const nodeSource = await realpath(process.execPath);
await cp(nodeSource, nodePath);
if (process.platform !== 'win32') await chmod(nodePath, 0o755);

if (process.platform === 'darwin') {
  // Ad-hoc sign the nested Node binary. Without this, an arm64 Mac can refuse
  // to execute the unsigned helper inside the signed app bundle.
  const signed = spawnSync('codesign', ['--force', '--sign', '-', nodePath], {
    encoding: 'utf8',
  });
  if (signed.status !== 0) {
    fail(`codesign failed for the bundled Node: ${signed.stderr ?? ''}`);
  }
  // The GitHub runner installs the official Node tarball. Fail early if a
  // local build accidentally points at a Homebrew binary with external dylibs.
  const linked = spawnSync('otool', ['-L', nodePath], { encoding: 'utf8' });
  if (
    linked.status === 0 &&
    (linked.stdout.includes('/opt/homebrew') ||
      linked.stdout.includes('/usr/local/opt'))
  ) {
    fail('the Node binary depends on Homebrew libraries; use the official Node build');
  }
}

await writeFile(
  path.join(OUT, 'ui', 'package.json'),
  `${JSON.stringify({ name: 'instanal-collector-runtime', private: true }, null, 2)}\n`,
  'utf8',
);

for (const name of ['playwright', 'playwright-core', 'fsevents']) {
  const source = path.join(UI_MODULES, name);
  if (!existsSync(source)) continue;
  await cp(source, path.join(OUT, 'ui', 'node_modules', name), {
    recursive: true,
  });
}

const assets = await readdir(OUT, { recursive: true });
let bytes = 0;
for (const asset of assets) {
  const target = path.join(OUT, asset);
  if (existsSync(target)) {
    const info = await stat(target);
    if (info.isFile()) bytes += info.size;
  }
}
console.log(
  `stage-collector: ${assets.length} entries, ${Math.round(bytes / 1024 / 1024)} MB`,
);
