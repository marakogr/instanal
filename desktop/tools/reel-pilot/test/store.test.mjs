import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ReelStore, readRecords } from '../src/store.mjs';

test('store appends new reels and skips known codes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reel-pilot-'));
  const path = join(dir, 'reels.jsonl');
  await writeFile(path, `${JSON.stringify({ code: 'AAA', status: 'ok' })}\n`, 'utf8');

  const store = await ReelStore.open(path);
  assert.equal(store.has('AAA'), true);
  assert.equal(store.has('BBB'), false);
  assert.equal(await store.add({ code: 'AAA', status: 'ok' }), false);
  assert.equal(await store.add({ code: 'BBB', status: 'ok' }), true);

  const rows = await readRecords(path);
  assert.deepEqual(rows.map((row) => row.code), ['AAA', 'BBB']);
});

test('a corrupted line does not break loading', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reel-pilot-'));
  const path = join(dir, 'reels.jsonl');
  await writeFile(path, `{broken\n${JSON.stringify({ code: 'CCC', status: 'ok' })}\n`, 'utf8');
  const store = await ReelStore.open(path);
  assert.equal(store.has('CCC'), true);
  assert.equal(store.has('DDD'), false);
  const text = await readFile(path, 'utf8');
  assert.match(text, /CCC/);
});

test('failed attempts stay in the log but do not block a retry', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reel-pilot-'));
  const path = join(dir, 'reels.jsonl');
  await writeFile(path, `${JSON.stringify({ code: 'EEE', status: 'error' })}\n`, 'utf8');
  const store = await ReelStore.open(path);
  assert.equal(store.has('EEE'), false);
  assert.equal(await store.add({ code: 'EEE', status: 'ok' }), true);
  assert.equal(store.has('EEE'), true);
  const rows = await readRecords(path);
  assert.equal(rows.length, 2);
});
