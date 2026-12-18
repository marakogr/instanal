import assert from 'node:assert/strict';
import test from 'node:test';

import { latest, summarize, toMarkdown } from '../src/report.mjs';

const ok = {
  code: 'AAA',
  status: 'ok',
  usage: { prompt_tokens: 100, completion_tokens: 50, prompt_cache_hit_tokens: 20 },
  cost: { input: 0.00001, output: 0.00002, total: 0.00003 },
  media: { bytes: 1000 },
  asr: { audio_seconds: 10, asr_seconds: 4 },
  analysis: { json: { topic: 'мем' }, elapsed_ms: 1000 },
};

test('the last attempt per reel wins', () => {
  const rows = latest([
    { code: 'AAA', status: 'error' },
    { code: 'BBB', status: 'ok' },
    { code: 'AAA', status: 'ok' },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.code === 'AAA').status, 'ok');
});

test('summary separates successes, errors and unavailable reels', () => {
  const summary = summarize([
    ok,
    { code: 'BBB', status: 'error', reason: 'fetch failed' },
    { code: 'CCC', status: 'unavailable', reason: 'gone' },
  ]);
  assert.equal(summary.total, 3);
  assert.equal(summary.ok, 1);
  assert.equal(summary.failed, 2);
  assert.equal(summary.unavailable, 1);
  assert.equal(summary.tokens.prompt, 100);
  assert.equal(summary.tokens.completion, 50);
  assert.ok(Math.abs(summary.cost.total - 0.00003) < 1e-12);
  assert.ok(Math.abs(summary.cost_per_reel - 0.00003) < 1e-12);
});

test('extrapolation multiplies the measured per-reel average', () => {  const summary = summarize([ok], { extrapolateTo: 1000 });
  assert.equal(summary.extrapolation.reels, 1000);
  assert.ok(Math.abs(summary.extrapolation.cost - 0.03) < 1e-9);
});

test('markdown report lists every reel and never includes transcripts', () => {
  const rows = [ok];
  const summary = summarize(rows);
  const markdown = toMarkdown(summary, rows);
  assert.match(markdown, /AAA/);
  assert.match(markdown, /мем/);
  assert.doesNotMatch(markdown, /transcript/i);
});

test('topic coverage counts reels without a topic as missing', () => {
  const summary = summarize([
    ok,
    { ...ok, code: 'BBB', analysis: { json: { topic: null, status: 'insufficient' }, elapsed_ms: 1 } },
  ]);
  assert.equal(summary.topics.classified, 1);
  assert.equal(summary.topics.missing, 1);
  assert.equal(summary.topics.coverage, 0.5);
});
