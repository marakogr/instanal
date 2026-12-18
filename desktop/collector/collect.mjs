#!/usr/bin/env node
/*
 * Opens a dedicated Yandex Browser profile and records Instagram GraphQL
 * message responses until the user presses "Stop" in the app or closes the
 * browser. Writes a minimal HAR without cookies or headers.
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { lookup } from 'node:dns/promises';
import path from 'node:path';
import { threadRoute, historyPage, validateSelection, stopReason, isOlderRequest, targetKey } from './history.mjs';
import { openChat, capturePage, closeExtraTabs, loginScreen } from './navigation.mjs';
import { scrollHistory } from './scroll.mjs';
import { HistoryProgress } from './progress.mjs';
import { progressEvent } from './date-progress.mjs';

const require = createRequire(new URL('../ui/package.json', import.meta.url));
const { chromium } = require('playwright');

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  return process.argv[index + 1] ?? fallback;
}

const output = argument('--out');
const profile = argument('--profile');
const cdpUrl = argument('--cdp');
const stopFile = argument('--stop-file');
const startUrl = argument('--url', 'https://www.instagram.com/direct/inbox/');
const selectionFile = argument('--selection');
let selection = null;
if (selectionFile) {
  try {
    selection = validateSelection(JSON.parse(await readFile(selectionFile, 'utf8')));
  } catch {
    console.error('COLLECTOR_ERROR: invalid_selection');
    process.exit(7);
  }
}
const chats = new Map();
const outcomes = [];
let active = null;
let generation = 0;
const requests = new WeakMap();
const pendingResponses = new Set();
let halted = null;
let paused = false;
const captureCancelled = new AbortController();

// Unexpected runtime errors are retried once by the app and reported by a
// stable code; never print page content, URLs or identifiers to stderr.
function fatalError(kind, error) {
  console.error(`COLLECTOR_ERROR: ${kind}: ${String(error?.name ?? 'Error')}`);
  process.exit(10);
}
process.on('uncaughtException', (error) => fatalError('uncaught', error));
process.on('unhandledRejection', (error) => fatalError('rejection', error));

function reportProgress(phase, reason = null) {
  if (!selection || !active) return;
  process.stdout.write(`${JSON.stringify(progressEvent(active, selection, phase, reason))}\n`);
}

if (!output || !profile) {
  console.error('usage: collect.mjs --out <file.har> --profile <dir> [--stop-file <file>]');
  process.exit(2);
}

function browserPath() {
  const candidates = [
    process.env.INSTANAL_BROWSER_PATH,
    path.join(process.env.LOCALAPPDATA ?? '', 'Yandex', 'YandexBrowser', 'Application', 'browser.exe'),
    path.join(process.env.ProgramFiles ?? '', 'Yandex', 'YandexBrowser', 'Application', 'browser.exe'),
    path.join(process.env['ProgramFiles(x86)'] ?? '', 'Yandex', 'YandexBrowser', 'Application', 'browser.exe'),
    '/Applications/Yandex.app/Contents/MacOS/Yandex',
    path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.ProgramFiles ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

mkdirSync(profile, { recursive: true });

const entries = [];
let capturedBytes = 0;
const MAX_BYTES = 96 * 1024 * 1024;

function isGraphql(url) {
  const parsed = new URL(url);
  return parsed.origin === 'https://www.instagram.com'
    && ['/api/graphql', '/api/graphql/', '/graphql/query', '/graphql/query/'].includes(parsed.pathname);
}

// In app-session mode Rust owns one long-lived browser window and passes its
// DevTools endpoint with --cdp. Without it the collector launches and closes
// its own browser, which keeps the standalone CLI behaviour.
const executablePath = cdpUrl ? null : browserPath();
if (!cdpUrl && !executablePath) {
  console.error('BROWSER_UNAVAILABLE: Яндекс Браузер или Chrome не найден');
  process.exit(4);
}

let networkReady = false;
for (let attempt = 1; attempt <= 3 && !networkReady; attempt += 1) {
  try {
    await lookup('www.instagram.com');
    networkReady = true;
  } catch {
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
if (!networkReady) {
  console.error(
    'NETWORK_ERROR: DNS не разрешает www.instagram.com. Проверьте DNS/VPN и повторите.',
  );
  process.exit(3);
}

let context;
if (cdpUrl) {
  try {
    const browser = await chromium.connectOverCDP(cdpUrl);
    context = browser.contexts()[0];
    if (!context) throw new Error('CDP browser has no default context');
  } catch (error) {
    console.error(`BROWSER_UNAVAILABLE: ${String(error).split('\n')[0]}`);
    process.exit(6);
  }
} else {
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath,
      headless: false,
      viewport: null,
      chromiumSandbox: true,
      args: [
        '--start-maximized',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-session-crashed-bubble',
        '--hide-crash-restore-bubble',
        '--disable-background-mode',
        '--disable-backgrounding-occluded-windows',
      ],
      acceptDownloads: false,
    });
  } catch (error) {
    console.error(`BROWSER_UNAVAILABLE: ${error.message}`);
    process.exit(4);
  }
}

let finished = false;
let finishPromise = null;
let resolveFinished;
const finishedPromise = new Promise((resolve) => {
  resolveFinished = resolve;
});

// The persistent profile keeps the Instagram session only after a clean
// browser shutdown, so a follow-up run must not start while it is flushing.
// A shared app-session browser (--cdp) stays open between runs instead.
async function closeBrowser() {
  if (cdpUrl) return;
  await Promise.race([
    context.close().catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 5000)),
  ]);
}

async function rememberChats() {
  for (const page of context.pages()) {
    if (!page.url().startsWith('https://www.instagram.com/')) continue;
    const links = await page.locator('a[href*="/direct/t/"]').evaluateAll((nodes) => nodes.map((node) => ({
      href: node.href, name: (node.innerText || node.getAttribute('aria-label') || '').trim().slice(0, 160),
    }))).catch(() => []);
    for (const link of links) {
      const route = threadRoute(link.href);
      if (route) chats.set(route, { route, name: link.name || 'Чат Instagram' });
    }
  }
}

async function finish() {
  if (finishPromise) return finishPromise;
  finished = true;
  captureCancelled.abort();
  finishPromise = (async () => {
    try {
      await rememberChats();
    } catch {
      // The window may already be gone; the HAR still has the captured pages.
    }
    await Promise.race([
      Promise.allSettled([...pendingResponses]),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
    // Resolve only after the profile is flushed, otherwise cookies of a fresh
    // login never reach the disk and the next run asks for a code again.
    await closeBrowser();
    resolveFinished();
  })();
  return finishPromise;
}

context.on('close', finish);
context.browser()?.on('disconnected', finish);
process.on('SIGINT', finish);

const stopWatch = stopFile
  ? setInterval(() => {
      if (existsSync(stopFile)) {
        const control = readFileSync(stopFile, 'utf8').trim();
        if (!['pause', 'resume', 'stop'].includes(control)) return;
        rmSync(stopFile, { force: true });
        if (control === 'pause' && selection) {
          paused = true;
          reportProgress('paused');
        } else if (control === 'resume' && selection) {
          paused = false;
          reportProgress('loading');
        } else if (control === 'stop') {
          halted = 'cancelled';
          clearInterval(stopWatch);
          finish();
        }
      }
    }, 250)
  : null;

context.on('request', (request) => requests.set(request, generation));
async function capture(response) {
  try {
    const url = response.url();
    if (!isGraphql(url)) return;
    if (response.request().method() !== 'POST') return;
    if ([401, 403, 429].includes(response.status())) {
      halted = response.status() === 429 ? 'rate_limited' : 'login_required';
      return;
    }
    if (response.status() >= 500) { halted = 'server_error'; return; }
    if (!response.ok()) return;
    const body = await response.text();
    const history = historyPage(body);
    if (!history) return;
    let changed = false;
    if (selection) {
      if (!active || requests.get(response.request()) !== generation) return;
      if (active.sourceId && active.sourceId !== history.id) {
        active.mismatch = true;
        return;
      }
      // A route-only target has no independent source ID: accept its initial
      // history only once that actual browser route is open.
      if (!active.target.source_id && threadRoute(page.url()) !== active.target.route) return;
      active.sourceId = history.id;
      if (active.startMs === null && history.newest !== null) active.startMs = history.newest;
      const previousCount = active.ids.size;
      const previousEnd = active.endConfirmed;
      for (const id of history.ids) active.ids.add(id);
      for (const id of history.messageIds) active.messageIds.add(id);
      if (history.oldest !== null) active.oldest = Math.min(active.oldest ?? Infinity, history.oldest);
      if (isOlderRequest(response.request().postData() ?? '') && history.hasNext === false) active.endConfirmed = true;
      changed = active.ids.size > previousCount || active.endConfirmed !== previousEnd;
    }
    if (capturedBytes + Buffer.byteLength(body) > MAX_BYTES) { halted = 'size_limit'; return; }
    capturedBytes += Buffer.byteLength(body);
    entries.push({ url: url.split('?')[0], body, status: response.status() });
    if (changed) {
      active.progress.notify();
      reportProgress(paused ? 'paused' : 'loading');
    }
    console.error(`captured history page (${entries.length})`);
  } catch {
    // A closed page or opaque response should not abort the capture.
  }
}
context.on('response', (response) => {
  const task = capture(response);
  pendingResponses.add(task);
  void task.finally(() => pendingResponses.delete(task));
});

let page;
try {
  page = await capturePage(context);
} catch (error) {
  console.error(`COLLECTOR_ERROR: browser_startup: ${String(error?.name ?? 'Error')}`);
  process.exit(6);
}
page.on('close', finish);

let opened = false;
for (let attempt = 1; attempt <= 4 && !opened && !finished; attempt += 1) {
  try {
    const response = await page.goto(startUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    });
    opened = Boolean(response && response.status() < 500);
  } catch (error) {
    console.error(`open attempt ${attempt} failed: ${String(error).split('\n')[0]}`);
  }
  if (!opened && !finished) {
    await Promise.race([
      new Promise((resolve) => setTimeout(resolve, 3000)),
      finishedPromise,
    ]);
  }
}

if (!opened && !finished) {
  console.error(
    'NETWORK_ERROR: не удалось открыть Instagram. Проверьте DNS/сеть и повторите.',
  );
  await closeBrowser();
  process.exit(3);
}

if (!finished) await closeExtraTabs(context, page);

console.error(
  'Instanal: войдите в Instagram, откройте нужный чат, прокрутите историю. Затем нажмите «Остановить запись» в приложении.',
);

// Keep the catalogue up to date while the user logs in / scrolls the inbox.
let catalogBusy = false;
const catalogWatch = setInterval(async () => {
  if (catalogBusy || finished || selection) return;
  catalogBusy = true;
  try {
    await rememberChats();
  } finally { catalogBusy = false; }
}, 1500);

const LOGIN_WAIT_MS = 10 * 60 * 1000;
const LOGIN_POLL_MS = 1000;

// The user may need a password and a one-time code from an authenticator app.
// Wait for that instead of closing the only window where the code can be typed.
async function waitForLogin() {
  const deadline = Date.now() + LOGIN_WAIT_MS;
  reportProgress('login');
  while (!finished && !halted) {
    let waiting = false;
    try {
      waiting = loginScreen(page.url());
    } catch {
      // A closed page ends the run through finish(); treat it as not waiting.
      waiting = false;
    }
    if (!waiting) return true;
    if (Date.now() >= deadline) return false;
    reportProgress(paused ? 'paused' : 'login');
    await new Promise((resolve) => setTimeout(resolve, LOGIN_POLL_MS));
  }
  return false;
}

const MANUAL_CHAT_WAIT_MS = LOGIN_WAIT_MS;

// The automatic inbox click can miss: the row may be lazy-rendered, the name
// may be drawn differently, or Instagram keeps a non-thread URL. Once the
// target's own history arrives, the chat is proven open by its source ID;
// otherwise keep the window open and let the user click the chat.
async function waitForManualChat() {
  const deadline = Date.now() + MANUAL_CHAT_WAIT_MS;
  reportProgress('manual');
  while (!finished && !halted) {
    if (active && active.ids.size > 0) return true;
    if (Date.now() >= deadline) return false;
    reportProgress(paused ? 'paused' : 'manual');
    await new Promise((resolve) => setTimeout(resolve, LOGIN_POLL_MS));
  }
  return false;
}

async function loadSelected() {
  for (const [index, target] of selection.targets.entries()) {
    if (finished || halted) break;
    generation += 1;
    active = { target, index: index + 1, startMs: null, sourceId: target.source_id ?? null, ids: new Set(), messageIds: new Set(), oldest: null, endConfirmed: false, mismatch: false, progress: new HistoryProgress() };
    reportProgress('opening');
    let reason = 'stalled';
    try {
      let route = await openChat(page, target, () => finished || Boolean(halted));
      let opened = Boolean(route);
      if (!opened && !finished && !halted && loginScreen(page.url())) {
        // Instagram redirected to a password / one-time-code / checkpoint
        // screen. Hold the window open instead of ending the run in seconds.
        const signedIn = await waitForLogin();
        if (signedIn) {
          route = await openChat(page, target, () => finished || Boolean(halted));
          opened = Boolean(route);
        } else {
          reason = 'login_required';
        }
      }
      if (!opened && reason !== 'login_required' && !finished && !halted) {
        // Auto-open failed. History of this exact source ID (captured right
        // now or earlier) proves the right chat is already loading; otherwise
        // ask the user to click the chat in the open window.
        if (active.ids.size === 0) await waitForManualChat();
        if (active.ids.size > 0) {
          opened = true;
          route = threadRoute(page.url());
        }
      }
      if (!opened) {
        if (reason === 'stalled') reason = 'chat_unavailable';
      } else {
      let previousCount = 0;
      let lastProgress = Date.now();
      await active.progress.waitSince(0, { signal: captureCancelled.signal });
      while (!finished && !halted) {
        if (paused) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          lastProgress = Date.now();
          continue;
        }
        if (loginScreen(page.url())) { reason = 'login_required'; break; }
        // Route-only targets rely on the URL. Source-identified targets are
        // verified by GraphQL ID, so an unfamiliar URL without a route is fine.
        if (route && threadRoute(page.url()) !== route) { reason = 'navigation_changed'; break; }
        const reached = stopReason(active, selection.from_ms);
        if (reached) { reason = reached; break; }
        if (active.ids.size > previousCount) lastProgress = Date.now();
        previousCount = active.ids.size;
        const idleMs = Date.now() - lastProgress;
        if (idleMs >= 30_000) { if (active.mismatch && active.ids.size === 0) reason = 'identity_mismatch'; break; }
        const version = active.progress.version;
        if (active.ids.size > 0) await scrollHistory(page, { wheelFallback: idleMs >= 2000 });
        await active.progress.waitSince(version, { signal: captureCancelled.signal });
      }
      }
    } catch { reason = 'browser_error'; }
    const finalReason = halted ?? (finished ? 'cancelled' : reason);
    reportProgress(['date_reached', 'history_start'].includes(finalReason) ? 'complete' : 'partial', finalReason);
    outcomes.push({ target_key: targetKey(target), source_id: active.sourceId, reason: finalReason, messages: active.ids.size });
    active = null;
    if (!finished && !halted) await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  for (const target of selection.targets) {
    const key = targetKey(target);
    if (!outcomes.some((item) => item.target_key === key)) outcomes.push({ target_key: key, source_id: null, reason: halted ?? 'cancelled', messages: 0 });
  }
  await finish();
}

const loading = selection ? loadSelected() : null;

await finishedPromise;
if (loading) await loading;
clearInterval(catalogWatch);
if (stopWatch) clearInterval(stopWatch);
if (stopFile) rmSync(stopFile, { force: true });

const har = {
  log: {
    version: '1.2',
    creator: { name: 'Instanal collector', version: '0.1.0' },
    entries: entries.map((entry, index) => ({
      pageref: 'instanal',
      startedDateTime: new Date(Date.now() + index).toISOString(),
      time: 0,
      _resourceType: 'xhr',
      request: {
        method: 'POST',
        url: entry.url,
        httpVersion: 'HTTP/1.1',
        headers: [],
        queryString: [],
        cookies: [],
        headersSize: -1,
        bodySize: -1,
      },
      response: {
        status: entry.status,
        statusText: 'OK',
        httpVersion: 'HTTP/1.1',
        headers: [],
        cookies: [],
        content: {
          size: Buffer.byteLength(entry.body),
          mimeType: 'application/json',
          text: entry.body,
        },
        redirectURL: '',
        headersSize: -1,
        bodySize: Buffer.byteLength(entry.body),
      },
      cache: {},
      timings: { send: 0, wait: 0, receive: 0 },
    })),
  },
};

await writeFile(path.resolve(output), JSON.stringify({ har, chats: [...chats.values()], outcomes }), 'utf8');
console.error(`Instanal: сохранено ${entries.length} страниц истории.`);
process.exit(entries.length > 0 || chats.size > 0 || selection ? 0 : 5);
