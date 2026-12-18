import assert from 'node:assert/strict';
import test from 'node:test';

import { ensureReadable } from '../src/asr.mjs';

test('readable transcripts pass through', () => {
  const parsed = { transcript: 'привет', audio_seconds: 1 };
  assert.equal(ensureReadable(parsed), parsed);
  assert.equal(ensureReadable({ transcript: '' }).transcript, '');
});

test('replacement characters are rejected instead of classified', () => {
  assert.throws(() => ensureReadable({ transcript: '\u0420\u0435\uFFFD\u0435\u0442' }), /not valid UTF-8/);
});

test('a missing transcript is rejected', () => {
  assert.throws(() => ensureReadable({}), /no transcript/);
  assert.throws(() => ensureReadable(null), /no transcript/);
});
