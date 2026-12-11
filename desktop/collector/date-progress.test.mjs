import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datePercent, progressEvent } from './date-progress.mjs';

test('progress follows elapsed dates, not message counts', () => {
  assert.equal(datePercent(1000, 750, 0), 25);
  assert.equal(datePercent(1000, 500, 0), 50);
  assert.equal(datePercent(1000, 1000, 0), 0);
  assert.equal(datePercent(1000, 1100, 0), 0);
  assert.equal(datePercent(1000, -100, 0), 99);
});

test('only a confirmed date or beginning of history can show 100%', () => {
  assert.equal(datePercent(1000, 0, 0), 99);
  assert.equal(datePercent(1000, 0, 0, 'cancelled'), 99);
  assert.equal(datePercent(1000, 0, 0, 'rate_limited'), 99);
  assert.equal(datePercent(1000, 0, 0, 'date_reached'), 100);
  assert.equal(datePercent(1000, 900, 0, 'history_start'), 100);
});

test('missing dates stay indeterminate and zero-width periods never divide by zero', () => {
  assert.equal(datePercent(null, null, 0), null);
  assert.equal(datePercent(1000, null, 0), null);
  assert.equal(datePercent(1000, 1000, 1000), 0);
  assert.equal(datePercent(500, 400, 1000), 0);
});

test('a new capture starts fresh and protocol contains no names, IDs or text', () => {
  const selection = { targets: [{ name: 'Private person', source_id: 'private-id' }], from_ms: 0 };
  const state = { index: 1, startMs: null, oldest: null, ids: new Set(['message-id']) };
  const event = progressEvent(state, selection, 'opening');
  assert.deepEqual(event, { chat_index: 1, chat_total: 1, phase: 'opening', start_ms: null, oldest_ms: null, from_ms: 0, percent: null, reason: null, messages: 0 });
  assert.ok(!JSON.stringify(event).includes('private'));
});

test('pausing preserves date progress and the unique message counter', () => {
  const state = { index: 1, startMs: 1000, oldest: 500, messageIds: new Set(['one', 'two', 'one']) };
  const selection = { targets: [{}], from_ms: 0 };
  const paused = progressEvent(state, selection, 'paused');
  const resumed = progressEvent(state, selection, 'loading');
  assert.equal(paused.messages, 2);
  assert.equal(paused.percent, 50);
  assert.equal(resumed.messages, paused.messages);
  assert.equal(resumed.oldest_ms, paused.oldest_ms);
});
