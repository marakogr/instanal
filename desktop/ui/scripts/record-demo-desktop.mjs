// Records the English README demo from the real desktop app.
//
// The app runs against an isolated synthetic library and a debug-only data
// directory override, so no real chat or database is opened. The analysis step
// is a real provider request; only aggregate metrics are sent.
//
// Prerequisites:
//   - a debug build that supports INSTANAL_DEMO_DATA_DIR;
//   - the synthetic demo database seeded with
//     `cargo run --manifest-path desktop/Cargo.toml -p instanal-core --example seed_demo -- <db>`;
//   - `ai-settings.json` with an enabled provider in the demo data folder;
//   - a configured provider key in the system keyring;
//   - ffmpeg on PATH; gifsicle is optional.
//
// Example:
//   $env:DEMO_APP = "<path>\instanal-desktop.exe"
//   npm --prefix desktop/ui run demo:gif:desktop

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const UI = path.resolve(import.meta.dirname, '..');
const ROOT = path.resolve(UI, '..', '..');
const CDP = process.env.DEMO_CDP ?? 'http://127.0.0.1:9223';
const CDP_PORT = new URL(CDP).port || '9223';
const VPN = 'http://127.0.0.1:1420';
const WIDTH = 1440;
const HEIGHT = 1000;
const OUT_GIF = path.join(ROOT, 'docs', 'assets', 'demo.gif');
const STAMP = new Date().toISOString().replace(/[:.]/g, '-');
const WORK = path.resolve(
  process.env.DEMO_WORK ??
    path.join(UI, 'e2e', 'artifacts', `demo-desktop-${STAMP}`),
);
const FRAMES = path.join(WORK, 'frames');
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message) {
  console.error(`record-demo-desktop: ${message}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) fail(`${command}: ${result.error.message}`);
  if (result.status !== 0)
    fail(`${command} exited with ${result.status}\n${result.stderr ?? ''}`);
  return result.stdout ?? '';
}

async function reachable(url) {
  try {
    const response = await fetch(url);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitFor(url, label, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await reachable(url)) return;
    await sleep(300);
  }
  fail(`${label} did not become reachable at ${url}`);
}

if (spawnSync(FFMPEG, ['-version'], { encoding: 'utf8' }).status !== 0)
  fail(`ffmpeg is not available (${FFMPEG})`);

fs.mkdirSync(FRAMES, { recursive: true });
fs.mkdirSync(path.dirname(OUT_GIF), { recursive: true });

const demoDataDir =
  process.env.DEMO_DATA_DIR ??
  path.join(process.env.APPDATA ?? os.homedir(), 'com.marakogr.instanal-demo');
const settingsPath = path.join(demoDataDir, 'ai-settings.json');
if (!fs.existsSync(settingsPath))
  fail(`missing ${settingsPath}; configure the demo provider first`);
if (!fs.existsSync(path.join(demoDataDir, 'instanal.sqlite')))
  fail(`missing demo database in ${demoDataDir}; run the seed example`);

let vite = null;
if (!(await reachable(VPN))) {
  const viteBin = path.join(UI, 'node_modules', 'vite', 'bin', 'vite.js');
  vite = spawn(
    process.execPath,
    [
      viteBin,
      '--host',
      '127.0.0.1',
      '--port',
      '1420',
      '--strictPort',
      '--bypass-lock',
    ],
    { cwd: UI, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  await waitFor(VPN, 'Vite');
}

let app = null;
if (!(await reachable(`${CDP}/json/version`))) {
  const appPath = process.env.DEMO_APP;
  if (!appPath) fail('set DEMO_APP to the debug instanal-desktop executable');
  app = spawn(appPath, [], {
    env: {
      ...process.env,
      INSTANAL_DEMO_DATA_DIR: demoDataDir,
      WEBVIEW2_USER_DATA_FOLDER: path.join(
        process.env.LOCALAPPDATA ?? os.tmpdir(),
        'com.marakogr.instanal-demo',
        'EBWebView',
      ),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP_PORT}`,
    },
    stdio: 'ignore',
  });
  await waitFor(`${CDP}/json/version`, 'the desktop app', 90_000);
}

const browser = await chromium.connectOverCDP(CDP);
const context = browser.contexts()[0];
const page = context.pages()[0];
const session = await context.newCDPSession(page);
await session.send('Emulation.setDeviceMetricsOverride', {
  width: WIDTH,
  height: HEIGHT,
  deviceScaleFactor: 1,
  mobile: false,
});
await page.locator('.sidebar').waitFor({ timeout: 30_000 });
for (let attempt = 0; attempt < 20; attempt += 1) {
  try {
    await page.evaluate(() => {
      localStorage.setItem('instanal.locale', 'en');
      localStorage.setItem('instanal.demoUi', '1');
    });
    break;
  } catch {
    await sleep(300);
  }
}
await page.reload({ waitUntil: 'networkidle' });
await session.send('Emulation.setDeviceMetricsOverride', {
  width: WIDTH,
  height: HEIGHT,
  deviceScaleFactor: 1,
  mobile: false,
});
await page.locator('.sidebar').waitFor();
await page.locator('.empty-state').waitFor();

const frames = [];
async function frame(seconds = 0.1) {
  const name = `frame-${String(frames.length + 1).padStart(4, '0')}.png`;
  await page.screenshot({ path: path.join(FRAMES, name) });
  frames.push({ name, seconds });
}

async function hold(ms) {
  const start = Date.now();
  const first = frames.length;
  do {
    await frame(0.1);
  } while (Date.now() - start < ms);
  const count = frames.length - first;
  if (count > 0) {
    const perFrame = ms / 1000 / count;
    for (let index = first; index < frames.length; index += 1) {
      frames[index].seconds = perFrame;
    }
  }
}

async function installOverlay() {
  await page.evaluate(() => {
    if (document.getElementById('demo-overlay')) return;
    const style = document.createElement('style');
    style.textContent = `
      #demo-overlay { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; }
      #demo-cursor {
        position: fixed; left: -100px; top: -100px; width: 16px; height: 16px;
        border-radius: 50%; background: rgba(255,255,255,.96);
        box-shadow: 0 0 0 2px rgba(10,13,20,.7), 0 4px 12px rgba(0,0,0,.45);
        transform: translate(-50%, -50%); opacity: 0;
      }
      #demo-caption {
        position: fixed; left: 50%; bottom: 72px; transform: translateX(-50%);
        max-width: 78%; padding: 10px 22px; border-radius: 999px;
        border: 1px solid rgba(255,255,255,.16);
        background: rgba(11,14,21,.88); color: #f8f9fb;
        font: 600 19px/1.28 'Onest', system-ui, sans-serif;
        text-align: center; white-space: nowrap; overflow: hidden;
        text-overflow: ellipsis; box-shadow: 0 8px 26px rgba(0,0,0,.45);
        display: none;
      }
    `;
    document.head.append(style);
    const host = document.createElement('div');
    host.id = 'demo-overlay';
    for (const id of ['demo-cursor', 'demo-caption']) {
      const node = document.createElement('div');
      node.id = id;
      host.append(node);
    }
    document.body.append(host);
  });
}

async function caption(text) {
  await page.evaluate((value) => {
    const node = document.getElementById('demo-caption');
    if (!node) return;
    node.textContent = value;
    node.style.display = value ? 'block' : 'none';
  }, text);
}

async function cursorAt(x, y, visible = true) {
  await page.evaluate(
    ({ x, y, visible }) => {
      const node = document.getElementById('demo-cursor');
      if (!node) return;
      node.style.left = `${x}px`;
      node.style.top = `${y}px`;
      node.style.opacity = visible ? '1' : '0';
    },
    { x, y, visible },
  );
}

async function animateTo(locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('target has no bounding box');
  const toX = Math.round(box.x + box.width / 2);
  const toY = Math.round(box.y + box.height / 2);
  const from = await page.evaluate(() => {
    const node = document.getElementById('demo-cursor');
    return node
      ? {
          x: Number.parseFloat(node.style.left) || 700,
          y: Number.parseFloat(node.style.top) || 900,
        }
      : { x: 700, y: 900 };
  });
  const distance = Math.hypot(toX - from.x, toY - from.y);
  const steps = Math.max(8, Math.min(14, Math.round(distance / 80)));
  for (let step = 1; step <= steps; step += 1) {
    const t = step / steps;
    const eased = 1 - (1 - t) ** 2.8;
    await cursorAt(
      Math.round(from.x + (toX - from.x) * eased),
      Math.round(from.y + (toY - from.y) * eased),
    );
    await frame(0.055);
  }
}

async function clickAnimated(locator) {
  await animateTo(locator);
  await locator.click();
  await frame(0.1);
}

async function waitForCharts(root = '.dashboard-grid') {
  await page.waitForFunction(
    (selector) => {
      const area = document.querySelector(selector);
      if (!area) return false;
      return (
        area.querySelectorAll('canvas').length >= 4 &&
        area.querySelectorAll('.fui-Spinner').length === 0
      );
    },
    root,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(500);
}

async function importSyntheticChat(rowIndex, options = {}) {
  await clickAnimated(page.getByRole('button', { name: 'Add data', exact: true }).first());
  await page.locator('.history-wizard').waitFor();
  await clickAnimated(page.getByRole('button', { name: 'Load from browser', exact: true }));
  await page.locator('.history-picker .history-chat-row').first().waitFor();
  if (options.holdPicker) await hold(options.holdPicker);
  await clickAnimated(page.locator('.history-picker .history-chat-row').nth(rowIndex));
  await page
    .getByRole('button', { name: 'Import 1 chat', exact: true })
    .waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(250);
  if (options.holdBeforeImport) await hold(options.holdBeforeImport);
  await clickAnimated(page.getByRole('button', { name: 'Import 1 chat', exact: true }));
  await page.locator('.demo-import-progress').waitFor();
  if (options.holdProgress) await hold(options.holdProgress);
  await page.locator('.history-done').waitFor();
  if (options.holdDone) await hold(options.holdDone);
  await clickAnimated(page.getByRole('button', { name: 'View statistics', exact: true }));
  await page.locator('.conversation .dashboard-grid').waitFor();
  await waitForCharts();
}

try {
  await installOverlay();
  await cursorAt(700, 920, false);

  await caption('Start with an empty library');
  await hold(1400);

  await caption('Import a chat export');
  await clickAnimated(
    page
      .locator('.empty-state')
      .getByRole('button', { name: 'Add data', exact: true }),
  );
  await page.locator('.history-wizard').waitFor();
  await hold(900);
  await clickAnimated(
    page.getByRole('button', { name: 'Load from browser', exact: true }),
  );
  await page.locator('.history-picker').waitFor();
  await caption('Choose a synthetic chat');
  await hold(900);
  await clickAnimated(
    page
      .locator('.history-picker .history-chat-row')
      .filter({ hasText: 'Trip to Kazan' }),
  );
  await page
    .getByRole('button', { name: 'Import 1 chat', exact: true })
    .waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(300);
  await hold(700);
  await clickAnimated(
    page.getByRole('button', { name: 'Import 1 chat', exact: true }),
  );
  await page.locator('.demo-import-progress').waitFor();
  await caption('The chat is stored on this computer');
  await hold(1700);
  await page.locator('.history-done').waitFor();
  await hold(1400);
  await clickAnimated(
    page.getByRole('button', { name: 'View statistics', exact: true }),
  );
  await page.locator('.conversation .dashboard-grid').waitFor();
  await waitForCharts();

  await caption('Chat card: Reels, reactions and rhythm');
  await hold(1600);

  await caption('One period and granularity for every chart');
  await animateTo(page.locator('.period-filter select'));
  await page.selectOption('.period-filter select', 'year');
  await page.selectOption('.granularity-select', 'week');
  await waitForCharts();
  await hold(1700);

  await caption('Collapse the sidebar for more room');
  await clickAnimated(page.locator('.sidebar-toggle'));
  await hold(1200);

  await caption('Import two more synthetic chats');
  await hold(500);
  await importSyntheticChat(0, { holdDone: 500 });
  await importSyntheticChat(1, { holdDone: 500 });

  await caption('Friend similarity by Reel topics');
  await clickAnimated(page.locator('.compare-nav'));
  await page.locator('.comparison').waitFor();
  const compareBoxes = page.locator('.compare-picker input[type="checkbox"]');
  const compareCount = await compareBoxes.count();
  for (let i = 0; i < Math.min(3, compareCount); i += 1) {
    const box = compareBoxes.nth(i);
    if (!(await box.isChecked().catch(() => false))) {
      await animateTo(box);
      await box.click({ force: true });
    }
  }
  const similarity = page.locator('.comparison-similarity');
  await similarity.waitFor({ timeout: 15000 });
  await similarity.scrollIntoViewIfNeeded();
  await page
    .waitForFunction(
      () => !!document.querySelector('.comparison-similarity canvas'),
      null,
      { timeout: 15000 },
    )
    .catch(() => {});
  await hold(2400);

  await clickAnimated(page.locator('.friend-row__main').first());
  await page.locator('.conversation .dashboard-grid').waitFor();
  await waitForCharts();
  await page.evaluate(() => {
    const main = document.querySelector('.main-content');
    if (main) main.scrollTop = 0;
  });
  await clickAnimated(page.locator('.sidebar-toggle'));
  await hold(800);

  await caption('Optional AI analysis');
  await clickAnimated(page.getByRole('tab', { name: 'Analysis', exact: true }));
  await page.locator('.analysis-panel').waitFor();
  await hold(1200);

  const detailed = page.getByRole('button', { name: 'Detailed', exact: true });
  await clickAnimated(detailed);
  await caption('A detailed pass over aggregate metrics');
  await hold(1000);

  await clickAnimated(
    page.getByRole('button', { name: 'Analyze', exact: true }),
  );
  await page.locator('.analysis-running').waitFor({ timeout: 10_000 });
  await cursorAt(700, 980, false);
  await caption('Only aggregates leave this computer');
  await hold(2600);

  await page.locator('.analysis-running').waitFor({
    state: 'detached',
    timeout: 180_000,
  });
  await page
    .locator('.analysis-view, .form-error')
    .first()
    .waitFor({ timeout: 10_000 });
  const error = await page
    .locator('.form-error')
    .first()
    .innerText()
    .catch(() => '');
  if (error) throw new Error(`analysis failed: ${error}`);
  await page.waitForTimeout(500);
  await caption('A real provider response, written for this chat');
  await hold(2200);

  await page.evaluate(() => {
    const main = document.querySelector('.main-content');
    if (main) main.scrollBy({ top: 520, behavior: 'smooth' });
  });
  await hold(1800);
  await caption('Everything else stays local');
  await hold(1400);
  await caption(null);
  await hold(300);
} finally {
  await browser.close();
  if (app) app.kill();
  if (vite) vite.kill();
}

const list = path.join(WORK, 'frames.txt');
const lines = [];
for (const item of frames) {
  lines.push(`file '${path.join(FRAMES, item.name).replaceAll("'", "'\\''")}'`);
  lines.push(`duration ${item.seconds}`);
}
if (frames.length) {
  lines.push(
    `file '${path.join(FRAMES, frames.at(-1).name).replaceAll("'", "'\\''")}'`,
  );
}
fs.writeFileSync(list, `${lines.join('\n')}\n`, 'utf8');

const rawGif = path.join(WORK, 'demo-raw.gif');
run(FFMPEG, [
  '-y',
  '-f',
  'concat',
  '-safe',
  '0',
  '-i',
  list,
  '-vf',
  'fps=10,scale=860:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3',
  '-loop',
  '0',
  rawGif,
]);

if (spawnSync('gifsicle', ['--version'], { encoding: 'utf8' }).status === 0) {
  run('gifsicle', ['-O3', '--lossy=40', rawGif, '-o', OUT_GIF]);
} else {
  fs.copyFileSync(rawGif, OUT_GIF);
}

console.log(
  `record-demo-desktop: ${frames.length} frames, ${Math.round(fs.statSync(OUT_GIF).size / 1024)} KiB`,
);
console.log(`record-demo-desktop: ${OUT_GIF}`);
