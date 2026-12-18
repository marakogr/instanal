import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { codeFromUrl, reelsFromFile } from '../src/sources.mjs';
import { parseArgs } from '../src/cli.mjs';

test('reel codes are extracted from reel, reels and post urls', () => {
  assert.equal(codeFromUrl('https://www.instagram.com/reel/AAA/'), 'AAA');
  assert.equal(codeFromUrl('https://www.instagram.com/reels/BBB'), 'BBB');
  assert.equal(codeFromUrl('https://www.instagram.com/p/CCC/?utm=1'), 'CCC');
  assert.equal(codeFromUrl('https://example.com/reel/DDD/'), 'DDD');
  assert.equal(codeFromUrl('not a url'), null);
});

test('url files accept bare codes, urls and duplicates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reel-pilot-'));
  const path = join(dir, 'urls.txt');
  await writeFile(
    path,
    'https://www.instagram.com/reel/AAA/\nBBB\nhttps://www.instagram.com/reel/AAA/\n',
    'utf8',
  );
  const items = await reelsFromFile(path);
  assert.deepEqual(items.map((item) => item.code), ['AAA', 'BBB']);
  assert.equal(items[1].url, 'https://www.instagram.com/reel/BBB/');
});

test('cli defaults stay conservative', () => {
  const args = parseArgs([]);
  assert.equal(args.limit, 10);
  assert.equal(args.schema, 'full');
  assert.equal(args.thinking, false);
  assert.equal(args['keep-media'], false);
  assert.equal(args.model, 'deepseek-flash');
});

test('cli flags and values parse', () => {
  const args = parseArgs(['--limit', '3', '--schema', 'minimal', '--thinking', '--keep-media']);
  assert.equal(args.limit, 3);
  assert.equal(args.schema, 'minimal');
  assert.equal(args.thinking, true);
  assert.equal(args['keep-media'], true);
  assert.throws(() => parseArgs(['--limit']), /missing value/);
});
