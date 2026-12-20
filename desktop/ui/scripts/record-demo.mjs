// Records the README demo GIF from the browser preview.
//
//   node desktop/ui/scripts/record-demo.mjs
//
// The preview has no Tauri bridge, so it can only read the synthetic demo
// chats. The import screen is the demo simulation as well: no real HAR, file
// picker, database or browser profile is involved.
//
// Requirements: Node.js, the UI dependencies and ffmpeg on PATH. gifsicle is
// optional and only makes the result smaller.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const UI = path.resolve(import.meta.dirname, '..');
const ROOT = path.resolve(UI, '..', '..');
const PORT = Number(process.env.DEMO_PORT ?? 1430);
const BASE = process.env.DEMO_BASE_URL ?? `http://127.0.0.1:${PORT}`;
const WIDTH = 1440;
const HEIGHT = 1000;
const OUT_GIF = path.join(ROOT, 'docs', 'assets', 'demo-ru.gif');
const STAMP = new Date().toISOString().replace(/[:.]/g, '-');
const WORK = path.resolve(
  process.env.DEMO_WORK ?? path.join(UI, 'e2e', 'artifacts', `demo-${STAMP}`),
);
const FRAMES = path.join(WORK, 'frames');
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message) {
  console.error(`record-demo: ${message}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) fail(`${command}: ${result.error.message}`);
  if (result.status !== 0)
    fail(`${command} exited with ${result.status}\n${result.stderr ?? ''}`);
  return result.stdout ?? '';
}

if (spawnSync(FFMPEG, ['-version'], { encoding: 'utf8' }).status !== 0)
  fail(`ffmpeg is not available (${FFMPEG})`);

fs.mkdirSync(FRAMES, { recursive: true });
fs.mkdirSync(path.dirname(OUT_GIF), { recursive: true });

let server = null;
async function waitForServer() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(BASE);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await sleep(300);
  }
  fail(`Vite did not start on ${BASE}`);
}

if (!process.env.DEMO_BASE_URL) {
  const vite = path.join(UI, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(vite)) fail(`vite not found at ${vite}; run npm ci`);
  server = spawn(
    process.execPath,
    [
      vite,
      '--host',
      '127.0.0.1',
      '--port',
      String(PORT),
      '--strictPort',
      '--bypass-lock',
    ],
    { cwd: UI, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  server.on('exit', (code) => {
    if (code && code !== 0) console.error(`vite exited with ${code}`);
  });
  await waitForServer();
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: WIDTH, height: HEIGHT },
  locale: 'ru-RU',
  colorScheme: 'dark',
});
const page = await context.newPage();

const frames = [];

async function frame(seconds = 0.12) {
  const name = `frame-${String(frames.length + 1).padStart(4, '0')}.png`;
  await page.screenshot({ path: path.join(FRAMES, name) });
  frames.push({ name, seconds });
}

async function hold(ms) {
  const start = Date.now();
  do {
    await frame(0.1);
  } while (Date.now() - start < ms);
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
  for (let step = 1; step <= 5; step += 1) {
    const t = step / 5;
    const eased = 1 - (1 - t) ** 2.2;
    await cursorAt(
      Math.round(from.x + (toX - from.x) * eased),
      Math.round(from.y + (toY - from.y) * eased),
    );
    await frame(0.1);
  }
  return { x: toX, y: toY };
}

async function clickAnimated(locator) {
  await animateTo(locator);
  await locator.click();
  await frame(0.1);
}

async function selectTab(name) {
  await clickAnimated(page.getByRole('tab', { name, exact: true }));
}

async function waitForCharts(root = '.dashboard-grid') {
  await page.waitForFunction(
    (selector) => {
      const area = document.querySelector(selector);
      if (!area) return false;
      const canvases = area.querySelectorAll('canvas').length;
      const spinners = area.querySelectorAll('.fui-Spinner').length;
      return canvases >= 4 && spinners === 0;
    },
    root,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(500);
}

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('.sidebar').waitFor();
  await page.locator('.conversation .dashboard-grid').waitFor();
  await waitForCharts();
  await installOverlay();
  await cursorAt(700, 920, false);

  await caption('Карточка чата: Reels, реакции и активность');
  await hold(1500);

  await caption('Сайдбар сворачивается в компактную панель');
  await clickAnimated(page.locator('.sidebar-toggle'));
  await hold(1100);
  await caption('И разворачивается обратно');
  await clickAnimated(page.locator('.sidebar-toggle'));
  await hold(700);

  // One period for every chart.
  await caption('Один период и гранулярность для всех графиков');
  await animateTo(page.locator('.period-filter select'));
  await page.selectOption('.period-filter select', 'year');
  await page.selectOption('.granularity-select', 'week');
  await waitForCharts();
  await hold(1700);

  // Messages tab.
  await caption('Сообщения, вложения и реакции');
  await selectTab('Сообщения');
  await page.locator('.chat-feed').first().waitFor();
  await page.locator('.chat-bubble').first().waitFor();
  await hold(1600);

  // Back to the overview and compare friends.
  await selectTab('Обзор');
  await page.locator('.dashboard-grid').waitFor();
  await waitForCharts();
  await caption('Сравнение до четырёх чатов на одном периоде');
  await clickAnimated(page.locator('.compare-nav'));
  await page.locator('.comparison').waitFor();
  const checkboxes = page.locator('.compare-picker input[type="checkbox"]');
  if ((await checkboxes.count()) >= 3) {
    await animateTo(checkboxes.nth(2));
    await checkboxes.nth(2).check();
  }
  await waitForCharts('.comparison');
  await hold(1000);
  await caption('Похожесть друзей по темам Reels');
  const similarity = page.locator('.comparison-similarity');
  await similarity.waitFor({ timeout: 15000 });
  await similarity.scrollIntoViewIfNeeded();
  await page
    .waitForFunction(
      () => {
        const section = document.querySelector('.comparison-similarity');
        return !!section?.querySelector('canvas');
      },
      null,
      { timeout: 15000 },
    )
    .catch(() => {});
  await hold(2400);

  // Demo import: synthetic chats only.
  await caption('Демо-импорт: только синтетические чаты');
  await clickAnimated(
    page.getByRole('button', { name: 'Добавить данные', exact: true }),
  );
  await page.locator('.history-wizard').waitFor();
  await hold(600);
  await clickAnimated(
    page.getByRole('button', { name: 'Загрузить из браузера' }),
  );
  await page.locator('.history-picker .history-chat-row').first().waitFor();
  await hold(500);
  await clickAnimated(
    page.locator('.history-picker .history-chat-row').nth(2),
  );
  await page
    .getByRole('button', { name: /Загрузить 1 чат/ })
    .waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(400);
  await hold(900);
  await clickAnimated(page.getByRole('button', { name: /Загрузить 1 чат/ }));
  await page.locator('.demo-import-progress').waitFor();
  await hold(1700);
  await page.locator('.history-done').waitFor();
  await hold(1200);

  await caption('Готовая карточка группы: всё считается локально');
  await clickAnimated(
    page.getByRole('button', { name: 'Посмотреть статистику' }),
  );
  await page.locator('.conversation .dashboard-grid').waitFor();
  await waitForCharts();
  await page.evaluate(() => {
    const main = document.querySelector('.main-content');
    if (main) main.scrollTop = 0;
  });
  await hold(1700);
  await caption(null);
  await hold(400);
} finally {
  await context.close();
  await browser.close();
  if (server) server.kill();
}

// Turn the timestamped frames into a GIF with one palette for the whole clip.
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

const gifsicle = spawnSync('gifsicle', ['--version'], { encoding: 'utf8' });
if (gifsicle.status === 0) {
  run('gifsicle', ['-O3', '--lossy=40', rawGif, '-o', OUT_GIF]);
} else {
  fs.copyFileSync(rawGif, OUT_GIF);
}

const size = fs.statSync(OUT_GIF).size;
console.log(
  `record-demo: ${frames.length} frames, ${Math.round(size / 1024)} KiB`,
);
console.log(`record-demo: ${OUT_GIF}`);
console.log(`record-demo: work dir ${WORK}`);
