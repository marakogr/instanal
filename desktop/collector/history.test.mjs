import test from 'node:test';
import assert from 'node:assert/strict';
import { threadRoute, historyPage, validateSelection, stopReason, isOlderRequest, targetKey } from './history.mjs';

test('only exact Instagram thread routes, without mixing route and source IDs', () => {
  assert.equal(threadRoute('https://www.instagram.com/direct/t/123/?x=1'), '/direct/t/123/');
  for (const url of ['https://evil.test/direct/t/123/', '/direct/inbox/', '/direct/t/abc/', 'https://www.instagram.com.evil.test/direct/t/123/']) {
    assert.equal(threadRoute(url), null);
  }
});

test('reads only confirmed history roots and millisecond timestamps', () => {
  const page = historyPage(JSON.stringify({ data: { fetch__SlideThread: { as_ig_direct_thread: {
    id: 'opaque-source-id', slide_messages: { edges: [{ node: { id: 'm1', timestamp_ms: '1700000000000' } }], page_info: { has_next_page: false } },
  } } } }));
  assert.equal(page.id, 'opaque-source-id');
  assert.equal(page.oldest, 1700000000000);
  assert.equal(page.hasNext, false);
  assert.equal(historyPage('not json'), null);
  assert.equal(historyPage('{"slide_messages":{}}'), null);
});

test('validates bounds and targets before opening a browser', () => {
  const selection = { targets: [{ route: '/direct/t/123/', name: 'Friend' }], from_ms: 1, until_ms: 2 };
  assert.equal(validateSelection(selection), selection);
  for (const change of [{ targets: [] }, { targets: [{ route: '/direct/inbox/', name: 'Friend' }] }, { until_ms: 1 }, { from_ms: NaN }]) {
    assert.throws(() => validateSelection({ ...selection, ...change }));
  }
});

test('accepts source-identified chats without inventing a route', () => {
  const target = { route: null, source_id: 'opaque-source-id', name: 'Friend', username: 'friend.handle' };
  const selection = { targets: [target], from_ms: 1, until_ms: 2 };
  assert.equal(validateSelection(selection), selection);
  assert.equal(targetKey(target), 'source:opaque-source-id');
  assert.equal(target.route, null);
  assert.throws(() => validateSelection({ ...selection, targets: [{ ...target, source_id: null }] }));
  assert.throws(() => validateSelection({ ...selection, targets: [target, target] }));
});

test('date loading rejects two different chats, not only duplicate targets', () => {
  const first = { route: '/direct/t/1/', name: 'First' };
  const second = { route: '/direct/t/2/', name: 'Second' };
  assert.throws(() => validateSelection({ targets: [first, second], from_ms: 1, until_ms: 2 }));
});

test('the live message counter excludes administrative events', () => {
  const body = JSON.stringify({ data: { get_slide_thread_nullable: { as_ig_direct_thread: {
    id: 'thread', slide_messages: { edges: [
      { node: { id: 'message', timestamp_ms: '1700000000000', content: { __typename: 'SlideMessageText' } } },
      { node: { id: 'admin', timestamp_ms: '1700000000001', content: { __typename: 'SlideMessageAdminText' } } },
    ], page_info: {} },
  } } } });
  assert.deepEqual(historyPage(body).messageIds, ['message']);
  assert.equal(historyPage(body).ids.length, 2);
});

test('idle never means complete; end requires a confirmed older page', () => {
  assert.equal(stopReason({ oldest: null, endConfirmed: false }, 100), null);
  assert.equal(stopReason({ oldest: 200, endConfirmed: false }, 100), null);
  assert.equal(stopReason({ oldest: 99, endConfirmed: false }, 100), 'date_reached');
  assert.equal(stopReason({ oldest: 200, endConfirmed: true }, 100), 'history_start');
  const data = (variables) => new URLSearchParams({ variables: JSON.stringify(variables) }).toString();
  assert.equal(isOlderRequest(data({ after: 'cursor', first: 20 })), true);
  assert.equal(isOlderRequest(data({ before: 'cursor', last: 20 })), false);
});
