import assert from 'node:assert/strict';
import test from 'node:test';

import { buildPayload, hashtagsFrom, parseAnswer, requestBody, shouldAttachCover, systemPrompt, userContent } from '../src/prompt.mjs';

const meta = {
  uploader: 'public_account',
  description: 'Смешной скетч\n\n#юмор #рекомендации',
  like_count: 100,
  comment_count: 5,
};

test('payload carries reel material only', () => {
  const payload = buildPayload({
    url: 'https://www.instagram.com/reel/AAA/',
    meta,
    transcript: 'привет',
    durationSec: 12.5,
  });
  const keys = Object.keys(payload).sort();
  assert.deepEqual(keys, [
    'author',
    'caption',
    'comments',
    'duration_sec',
    'hashtags',
    'likes',
    'source',
    'transcript_asr',
    'url',
  ]);
  for (const forbidden of ['sender', 'sender_name', 'sender_id', 'message_id', 'conversation', 'reaction']) {
    assert.equal(forbidden in payload, false, `${forbidden} must not be sent`);
  }
});

test('hashtags are split and deduplicated', () => {
  assert.deepEqual(hashtagsFrom('#юмор #юмор #рекомендации'), ['#юмор', '#рекомендации']);
  assert.deepEqual(hashtagsFrom('без тегов'), []);
});

test('missing transcript is sent as null, not invented', () => {
  const payload = buildPayload({ url: 'u', meta, transcript: '', durationSec: null });
  assert.equal(payload.transcript_asr, null);
  assert.equal(payload.duration_sec, null);
});

test('full and minimal prompts share the topic list', () => {
  const full = systemPrompt('full');
  const minimal = systemPrompt('minimal');
  assert.match(full, /отношения_знакомства/);
  assert.match(minimal, /отношения_знакомства/);
  assert.match(full, /Хештеги не считай содержимым/);
  assert.throws(() => systemPrompt('unknown'), /unknown schema/);
});

test('thinking is disabled unless explicitly enabled', () => {
  const body = requestBody({
    model: 'deepseek-flash',
    schema: 'minimal',
    payload: { a: 1 },
    thinking: false,
  });
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.equal(body.model, 'deepseek-flash');
  assert.equal(body.messages.length, 2);

  const thinking = requestBody({ model: 'm', schema: 'full', payload: {}, thinking: true });
  assert.equal('thinking' in thinking, false);
});

test('answers wrapped in markdown fences are parsed', () => {
  assert.deepEqual(parseAnswer('```json\n{"a":1}\n```').json, { a: 1 });
  assert.equal(parseAnswer('not json').json, null);
});

test('text-only content stays a plain string', () => {
  assert.equal(userContent({ a: 1 }), '{"a":1}');
});

test('a cover becomes a second content part, so one call still classifies', () => {  const content = userContent({ a: 1 }, { mime: 'image/jpeg', base64: 'QQ==' });
  assert.equal(Array.isArray(content), true);
  assert.equal(content.length, 2);
  assert.equal(content[0].type, 'text');
  assert.equal(content[1].type, 'image_url');
  assert.equal(content[1].image_url.url, 'data:image/jpeg;base64,QQ==');

  const body = requestBody({
    model: 'deepseek-flash',
    schema: 'full',
    payload: { a: 1 },
    image: { mime: 'image/jpeg', base64: 'QQ==' },
  });
  assert.equal(Array.isArray(body.messages[1].content), true);
});

test('cover routing sends the image only when text cannot decide', () => {
  assert.equal(shouldAttachCover({ mode: 'off', hasAudio: true, transcriptChars: 500 }), false);
  assert.equal(shouldAttachCover({ mode: 'always', hasAudio: true, transcriptChars: 500 }), true);
  assert.equal(shouldAttachCover({ mode: 'auto', hasAudio: false, transcriptChars: 0 }), true);
  assert.equal(shouldAttachCover({ mode: 'auto', hasAudio: true, transcriptChars: 12 }), true);
  assert.equal(shouldAttachCover({ mode: 'auto', hasAudio: true, transcriptChars: 200 }), false);
  assert.equal(shouldAttachCover({ mode: 'auto', media: 'none', hasAudio: true, transcriptChars: 200 }), true);
  assert.throws(() => shouldAttachCover({ mode: 'sometimes' }), /unknown vision mode/);
});
