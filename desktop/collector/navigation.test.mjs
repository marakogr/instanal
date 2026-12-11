import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { openChat, capturePage, closeExtraBlankTabs } from './navigation.mjs';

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
    await closeExtraBlankTabs(context, page);
    assert.deepEqual(context.pages(), [page, other]);
  });
});
