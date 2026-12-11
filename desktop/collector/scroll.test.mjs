import { createRequire } from 'node:module';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { historyScrollPoint, scrollHistory } from './scroll.mjs';

const require = createRequire(new URL('../ui/package.json', import.meta.url));
const { chromium } = require('playwright');
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

test('scrolls the message pane when its left edge is before 30% of a maximized window', async () => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  try {
    await page.setContent(`<style>
      #inbox { position:absolute;left:80px;top:100px;width:260px;height:700px;overflow:auto }
      #chat { position:absolute;left:350px;top:100px;width:1560px;height:700px;overflow:auto }
    </style><div id="inbox"><div style="height:4000px">Inbox</div></div>
      <div id="chat"><div style="height:6000px">Messages</div></div>
      <input id="compose" value="Unsent draft" style="position:absolute;top:950px">
      <script>window.homeTargets=[];window.addEventListener('keydown',event=>{if(event.key==='Home')window.homeTargets.push(event.target.id)});</script>`);
    await page.evaluate(() => { document.querySelector('#chat').scrollTop = 5000; document.querySelector('#inbox').scrollTop = 1000; });
    await page.locator('#compose').focus();
    const point = await page.evaluate(historyScrollPoint);
    assert.equal(point.mode, 'container');
    assert.ok(point.x > 350);
    assert.equal(await scrollHistory(page), 'container');
    await page.waitForFunction(() => document.querySelector('#chat').scrollTop === 0);
    assert.deepEqual(await page.evaluate(() => window.homeTargets), ['chat']);
    assert.equal(await page.locator('#compose').inputValue(), 'Unsent draft');
    assert.equal(await page.locator('#chat').getAttribute('tabindex'), null);
    assert.equal(await page.locator('#inbox').evaluate((element) => element.scrollTop), 1000);
  } finally { await page.close(); }
});

test('sends wheel events to a virtualized message pane without touching the inbox', async () => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  try {
    await page.setContent(`<div id="inbox" style="position:absolute;left:80px;width:260px;height:800px;overflow:auto"><div style="height:4000px">Inbox</div></div>
      <main id="chat" style="position:absolute;left:350px;right:0;top:100px;bottom:0;overflow:hidden">Messages</main>
      <script>window.wheels=0;document.querySelector('#chat').addEventListener('wheel',()=>window.wheels++);</script>`);
    assert.equal(await scrollHistory(page, { wheelFallback: true }), 'viewport');
    await page.waitForFunction(() => window.wheels > 0);
    assert.equal(await page.locator('#inbox').evaluate((element) => element.scrollTop), 0);
  } finally { await page.close(); }
});

test('Home bubbles to a virtualized message handler without clicking content', async () => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  try {
    await page.setContent(`<main id="chat" tabindex="0" style="position:absolute;left:350px;right:0;top:100px;bottom:0;overflow:hidden">Messages</main>
      <script>window.homes=0;window.clicks=0;document.querySelector('#chat').addEventListener('keydown',event=>{if(event.key==='Home')window.homes++});document.addEventListener('click',()=>window.clicks++);</script>`);
    assert.equal(await scrollHistory(page), 'viewport');
    assert.equal(await page.evaluate(() => window.homes), 1);
    assert.equal(await page.evaluate(() => window.clicks), 0);
    assert.equal(await page.locator('#chat').getAttribute('tabindex'), '0');
  } finally { await page.close(); }
});
