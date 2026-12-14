import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { openChat, capturePage, closeExtraTabs, loginScreen } from './navigation.mjs';

const require = createRequire(new URL('../ui/package.json', import.meta.url));
const { chromium } = require('playwright');
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function syntheticInbox(html, run) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, serviceWorkers: 'block' });
  const requests = [];
  // Every network request is intercepted; no real account, cookies or API.
  await context.route('**/*', async (route) => {
    requests.push(route.request().url());
    await route.fulfill({ contentType: 'text/html', body: `<aside style="margin-left:100px;width:300px">${html}</aside>` });
  });
  try { await run(await context.newPage(), requests); }
  finally { await context.close(); }
}

test('recognises only Instagram login, two-factor and checkpoint screens', () => {
  for (const url of [
    'https://www.instagram.com/accounts/login/',
    'https://www.instagram.com/accounts/login/two_factor/',
    'https://www.instagram.com/accounts/password/reset/',
    'https://www.instagram.com/challenge/12345/',
    'https://www.instagram.com/checkpoint/abc?next=%2F',
  ]) {
    assert.equal(loginScreen(url), true, url);
  }
  for (const url of [
    'https://www.instagram.com/direct/inbox/',
    'https://www.instagram.com/direct/t/123/',
    'https://www.instagram.com.evil.test/accounts/login/',
    'https://evil.test/accounts/login/',
    '/direct/t/123/',
    'not a url',
  ]) {
    assert.equal(loginScreen(url), false, url);
  }
});

test('clicks a row whose name is followed by metadata without separators', async () => {
  await syntheticInbox('<div role="button" tabindex="0" onclick="history.pushState({}, \'\', \'/direct/t/555/\')"><span>Friendly Name</span><span>@friendly.handle</span><span>2 min</span></div>', async (page) => {
    const route = await openChat(page, { route: null, source_id: 'opaque', name: 'Friendly Name', username: 'friendly.handle' });
    assert.equal(route, '/direct/t/555/');
  });
});

test('clicks a row whose secondary line is glued to the name without a separator', async () => {
  await syntheticInbox('<div role="button" tabindex="0" onclick="history.pushState({}, \'\', \'/direct/t/556/\')"><span>Friendly Name</span><span>friendly.handle</span></div>', async (page) => {
    const route = await openChat(page, { route: null, source_id: 'opaque', name: 'Friendly Name', username: 'friendly.handle' });
    assert.equal(route, '/direct/t/556/');
  });
});

test('clicks a unique row sharing a long first name but not the second token', async () => {
  await syntheticInbox('<button onclick="history.pushState({}, \'\', \'/direct/t/557/\')">Friendly Person</button>', async (page) => {
    const route = await openChat(page, { route: null, source_id: 'opaque', name: 'Friendly Name' });
    assert.equal(route, '/direct/t/557/');
  });
});

test('does not pick between two rows that only share the first name', async () => {
  await syntheticInbox('<button onclick="history.pushState({}, \'\', \'/direct/t/1/\')">Friendly One</button><button onclick="history.pushState({}, \'\', \'/direct/t/2/\')">Friendly Two</button>', async (page) => {
    assert.equal(await openChat(page, { route: null, source_id: 'opaque', name: 'Friendly Name' }), null);
    assert.equal(page.url(), 'https://www.instagram.com/direct/inbox/');
  });
});

test('clicks a row block that is not a link or button', async () => {
  await syntheticInbox('<div onclick="history.pushState({}, \'\', \'/direct/t/558/\')"><div><span>Friendly Name</span></div><div>friendly.handle</div></div>', async (page) => {
    const route = await openChat(page, { route: null, source_id: 'opaque', name: 'Friendly Name', username: 'friendly.handle' });
    assert.equal(route, '/direct/t/558/');
  });
});

test('does not confuse a longer name with the target label', async () => {
  await syntheticInbox('<button onclick="history.pushState({}, \'\', \'/direct/t/777/\')">Annabelle</button>', async (page) => {
    const started = Date.now();
    assert.equal(await openChat(page, { route: null, source_id: 'opaque', name: 'Anna' }, () => Date.now() - started > 100), null);
    assert.equal(page.url(), 'https://www.instagram.com/direct/inbox/');
  });
});

test('opens a numeric source ID directly and keeps opaque IDs out of URLs', async () => {
  await syntheticInbox('<div role="button" tabindex="0"><span>Unused</span></div>', async (page, requests) => {
    assert.equal(await openChat(page, { route: null, source_id: '123456789', name: 'Friend' }), '/direct/t/123456789/');
    assert.deepEqual(requests, ['https://www.instagram.com/direct/t/123456789/']);
  });
});

test('opens a button-based inbox row without guessing an URL from the GraphQL ID', async () => {
  await syntheticInbox('<div role="button" tabindex="0" onclick="history.pushState({}, \'\', \'/direct/t/987/\')"><span>friend.handle</span></div>', async (page, requests) => {
    const route = await openChat(page, { route: null, source_id: 'opaque-not-a-route', name: 'Friend', username: 'friend.handle' });
    assert.equal(route, '/direct/t/987/');
    assert.deepEqual(requests, ['https://www.instagram.com/direct/inbox/']);
    assert.ok(!requests.some((url) => url.includes('opaque-not-a-route')));
  });
});

test('does not choose between two visible people with the same name', async () => {
  await syntheticInbox('<button>Same Name</button><button>Same Name</button>', async (page) => {
    assert.equal(await openChat(page, { source_id: 'opaque', name: 'Same Name' }), null);
    assert.equal(page.url(), 'https://www.instagram.com/direct/inbox/');
  });
});

test('uses a known exact route and honours cancellation before navigation', async () => {
  await syntheticInbox('', async (page, requests) => {
    assert.equal(await openChat(page, { route: '/direct/t/123/', name: 'Friend' }, () => true), null);
    assert.equal(requests.length, 0);
    assert.equal(await openChat(page, { route: '/direct/t/123/', name: 'Friend' }), '/direct/t/123/');
    assert.deepEqual(requests, ['https://www.instagram.com/direct/t/123/']);
  });
});

test('closes restored Instagram and blank tabs but keeps foreign ones', async () => {
  await syntheticInbox('', async (page) => {
    const context = page.context();
    await page.goto('https://www.instagram.com/direct/t/111/');
    const restored = await context.newPage();
    await restored.goto('https://www.instagram.com/direct/t/222/');
    const foreign = await context.newPage();
    await foreign.goto('https://example.test/keep');
    assert.equal(await capturePage(context), page);
    assert.deepEqual(context.pages(), [page, foreign]);
  });
});

test('reuses Instagram and closes only redundant blank tabs, including late startup tabs', async () => {
  await syntheticInbox('', async (page) => {
    const context = page.context();
    await page.goto('https://www.instagram.com/direct/inbox/');
    await context.newPage();
    await context.newPage();
    const other = await context.newPage();
    await other.goto('https://example.test/keep');
    assert.equal(await capturePage(context), page);
    assert.deepEqual(context.pages(), [page, other]);
    await context.newPage();
    await closeExtraTabs(context, page);
    assert.deepEqual(context.pages(), [page, other]);
  });
});
