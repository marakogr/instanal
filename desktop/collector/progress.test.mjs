import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HistoryProgress } from './progress.mjs';

test('a new page wakes the loader after 250ms, not a fixed 2 seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const progress = new HistoryProgress();
  let resolved = false;
  const waiting = progress.waitSince(0).then(() => { resolved = true; });
  progress.notify();
  t.mock.timers.tick(249);
  await Promise.resolve();
  assert.equal(resolved, false);
  t.mock.timers.tick(1);
  await waiting;
  assert.equal(resolved, true);
  assert.equal(progress.listeners.size, 0);
});

test('does not miss a page received before the wait was registered', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const progress = new HistoryProgress();
  progress.notify();
  const waiting = progress.waitSince(0);
  t.mock.timers.tick(250);
  await waiting;
  assert.equal(progress.listeners.size, 0);
});

test('no progress waits for the timeout, without pretending a page arrived', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const progress = new HistoryProgress();
  let resolved = false;
  const waiting = progress.waitSince(0).then(() => { resolved = true; });
  t.mock.timers.tick(1999);
  await Promise.resolve();
  assert.equal(resolved, false);
  t.mock.timers.tick(1);
  await waiting;
  assert.equal(progress.version, 0);
  assert.equal(progress.listeners.size, 0);
});

test('stop cancels the wait immediately and removes its listener', async () => {
  const progress = new HistoryProgress();
  const controller = new AbortController();
  const waiting = progress.waitSince(0, { signal: controller.signal });
  controller.abort();
  await waiting;
  assert.equal(progress.listeners.size, 0);
  await progress.waitSince(0, { signal: controller.signal });
});
