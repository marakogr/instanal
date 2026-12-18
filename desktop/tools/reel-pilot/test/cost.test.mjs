import assert from 'node:assert/strict';
import test from 'node:test';

import { costOf, isPeak, rates, sumCosts } from '../src/cost.mjs';

const usage = {
  prompt_tokens: 925,
  completion_tokens: 292,
  prompt_cache_hit_tokens: 0,
  prompt_cache_miss_tokens: 925,
};

test('weekends are off-peak', () => {
  assert.equal(isPeak(new Date('2026-12-12T02:00:00Z')), false);
  assert.equal(isPeak(new Date('2026-12-13T07:00:00Z')), false);
});

test('weekday peak windows are 01-04 and 06-10 UTC', () => {
  assert.equal(isPeak(new Date('2026-12-14T02:00:00Z')), true);
  assert.equal(isPeak(new Date('2026-12-14T07:00:00Z')), true);
  assert.equal(isPeak(new Date('2026-12-14T00:30:00Z')), false);
  assert.equal(isPeak(new Date('2026-12-14T04:00:00Z')), false);
  assert.equal(isPeak(new Date('2026-12-14T10:00:00Z')), false);
});

test('off-peak cost matches the flash price list', () => {
  const cost = costOf('deepseek-flash', usage, new Date('2026-12-12T12:00:00Z'));
  assert.equal(cost.tier, 'off-peak');
  assert.ok(Math.abs(cost.input - (925 * 0.15) / 1e6) < 1e-12);
  assert.ok(Math.abs(cost.output - (292 * 0.6) / 1e6) < 1e-12);
  assert.ok(Math.abs(cost.total - 0.000314) < 1e-6);
});

test('peak doubles the off-peak total', () => {
  const off = costOf('deepseek-flash', usage, new Date('2026-12-12T12:00:00Z'));
  const peak = costOf('deepseek-flash', usage, new Date('2026-12-14T02:00:00Z'));
  assert.equal(peak.tier, 'peak');
  assert.ok(Math.abs(peak.total - off.total * 2) < 1e-12);
});

test('cache hits are billed at the hit rate', () => {
  const cost = costOf(
    'deepseek-flash',
    { prompt_tokens: 1000, prompt_cache_hit_tokens: 1000, completion_tokens: 0 },
    new Date('2026-12-12T12:00:00Z'),
  );
  assert.ok(Math.abs(cost.input - (1000 * 0.003) / 1e6) < 1e-12);
});

test('missing cache split falls back to prompt tokens as misses', () => {
  const cost = costOf('deepseek-flash', { prompt_tokens: 100, completion_tokens: 10 }, new Date('2026-12-12T12:00:00Z'));
  assert.ok(Math.abs(cost.input - (100 * 0.15) / 1e6) < 1e-12);
});

test('unknown models are rejected instead of guessed', () => {
  assert.throws(() => rates('gpt-4o', new Date()), /unknown model pricing/);
});

test('costs sum across reels', () => {
  const one = { input: 1e-6, output: 2e-6, total: 3e-6 };
  assert.deepEqual(sumCosts([one, one]), { input: 2e-6, output: 4e-6, total: 6e-6 });
});
