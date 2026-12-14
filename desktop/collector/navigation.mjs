import { threadRoute } from './history.mjs';

// Instagram asks for a password, a one-time code or a security checkpoint on
// these paths. Waiting here keeps the browser open while the user finishes.
const AUTH_PATH =
  /^\/(accounts\/(login|signup|emailsignup|password|two_factor)|challenge|checkpoint|two_factor)/;

export function loginScreen(raw) {
  try {
    const url = new URL(raw, 'https://www.instagram.com');
    if (url.origin !== 'https://www.instagram.com') return false;
    return AUTH_PATH.test(url.pathname);
  } catch {
    return false;
  }
}

function isStaleTab(page) {
  const url = page.url();
  if (url === 'about:blank') return true;
  try {
    return new URL(url).origin === 'https://www.instagram.com';
  } catch {
    return false;
  }
}

// Restored sessions and browser startup may leave extra blank tabs or old
// Instagram tabs in the dedicated profile. Close them so every run neither
// piles up tabs nor inherits a stale page; unrelated tabs are left alone.
export async function closeExtraTabs(context, keep) {
  const extra = context.pages().filter((page) => page !== keep && isStaleTab(page));
  await Promise.allSettled(extra.map((page) => page.close()));
}

export async function capturePage(context) {
  const pages = context.pages();
  const page = pages.find((candidate) => candidate.url().startsWith('https://www.instagram.com/'))
    ?? pages.find((candidate) => candidate.url() === 'about:blank')
    ?? await context.newPage();
  await closeExtraTabs(context, page);
  return page;
}

const ROW_SELECTOR = 'a, button, [role="button"], [role="link"], [tabindex="0"]';

// Finds the visible inbox row in the left pane that best matches one of the
// labels. A row carries a time, unread badge or username after the name, and
// Instagram may glue the secondary line to the name without a separator, so
// comparison works on word tokens: a full label prefix always wins; sharing
// only the first long token is accepted when it is unique in the list.
async function inboxRows(page, labels) {
  return page.evaluate(({ labels, selector }) => {
    const width = innerWidth;
    const height = innerHeight;
    const clean = (value) => (value || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .normalize('NFC')
      .toLocaleLowerCase();
    const tokens = (value) => clean(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const wanted = labels.map(tokens).filter((list) => list.length > 0);
    const rawLabels = labels.map(clean).filter(Boolean);
    if (!wanted.length) return { rows: [], ambiguous: false };
    const word = /[\p{L}\p{N}]/u;
    const bounded = (text, label) => {
      if (!label) return false;
      for (let index = text.indexOf(label); index !== -1; index = text.indexOf(label, index + 1)) {
        if (!word.test(text.charAt(index - 1)) && !word.test(text.charAt(index + label.length))) return true;
      }
      return false;
    };
    const scoreNode = (node) => {
      const box = node.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return null;
      // Only the left inbox pane, never a message bubble or profile header.
      if (box.x < 0 || box.width > width * 0.55 || box.x + box.width / 2 > width * 0.55) return null;
      if (box.y < 0 || box.y + box.height > height) return null;
      if (box.height > 200) return null;
      const raw = [node.innerText, node.getAttribute('aria-label'), node.getAttribute('title')]
        .filter(Boolean)
        .join('\n');
      const rowTokens = tokens(raw);
      if (!rowTokens.length) return null;
      let score = 0;
      for (const label of wanted) {
        let matched = 0;
        while (matched < label.length && matched < rowTokens.length && rowTokens[matched] === label[matched]) matched += 1;
        if (matched === 0) continue;
        const full = matched === label.length;
        if (!full && label[0].length < 3) continue;
        score = Math.max(score, (full ? 100 : 0) + matched);
      }
      if (score === 0 && (rawLabels.some((label) => bounded(clean(raw), label))
        || wanted.some((label) => bounded(clean(raw), label.join(' '))))) score = 1;
      if (score === 0) return null;
      return { node, score, x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const pick = (candidates) => {
      if (!candidates.length) return { rows: [], ambiguous: false };
      const best = Math.max(...candidates.map((item) => item.score));
      const top = candidates.filter((item) => item.score === best);
      return { rows: top.map(({ x, y }) => ({ x, y })), ambiguous: top.length > 1 };
    };

    const clickable = [];
    for (const node of document.querySelectorAll(selector)) {
      // Prefer the outer link/button over clickable spans inside it.
      if (node.parentElement && node.parentElement.closest(selector)) continue;
      const scored = scoreNode(node);
      if (scored) clickable.push(scored);
    }
    const first = pick(clickable);
    if (first.rows.length) return first;

    // Some builds render rows without a link/button role: fall back to any
    // row-sized block in the left pane, keeping only the outermost matched one.
    const blocks = [];
    for (const node of document.querySelectorAll('div, li, a, button, [role], [tabindex]')) {
      const scored = scoreNode(node);
      if (scored) blocks.push(scored);
    }
    const kept = blocks.filter((item) => !blocks.some((other) => other !== item && other.node.contains(item.node)));
    return pick(kept);
  }, { labels, selector: ROW_SELECTOR });
}

async function scrollInbox(page, { reset = false, direction = 1 } = {}) {
  const scrolled = await page.evaluate(({ reset, direction }) => {
    const width = innerWidth;
    const panes = [...document.querySelectorAll('*')].filter((element) => {
      const style = getComputedStyle(element);
      if (!/(auto|scroll)/.test(style.overflowY)) return false;
      if (element.scrollHeight <= element.clientHeight + 20) return false;
      const box = element.getBoundingClientRect();
      return box.width > 100 && box.height > 150 && box.x < width * 0.55
        && box.x + box.width / 2 <= width * 0.55;
    });
    panes.sort((a, b) => b.scrollHeight - a.scrollHeight);
    const list = panes[0];
    if (!list) return false;
    if (reset) list.scrollTop = 0;
    else list.scrollTop += direction * Math.max(200, Math.floor(list.clientHeight * 0.8));
    return true;
  }, { reset, direction });
  if (!scrolled && !reset) {
    const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    await page.mouse.move(Math.min(size.width * 0.25, 500), size.height / 2);
    await page.mouse.wheel(0, direction * 900);
  }
  await page.waitForTimeout(400);
}

// An opaque source ID is never turned into a guessed browser URL. A purely
// numeric GraphQL thread ID is the same ID Instagram puts into /direct/t/<id>/
// links, so it is tried directly first; the caller still verifies every
// response by source_id. Some Instagram versions render inbox rows as
// buttons, rather than /direct/t/... links, so the inbox list stays a fallback.
export async function openChat(page, target, cancelled = () => false) {
  if (cancelled()) return null;
  if (target.route) {
    await page.goto(`https://www.instagram.com${target.route}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    return threadRoute(page.url()) === target.route ? target.route : null;
  }

  if (typeof target.source_id === 'string' && /^\d+$/.test(target.source_id)) {
    const direct = `/direct/t/${target.source_id}/`;
    await page.goto(`https://www.instagram.com${direct}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    if (threadRoute(page.url()) === direct) return direct;
    if (loginScreen(page.url())) return null;
  }

  await page.goto('https://www.instagram.com/direct/inbox/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
  const labels = [...new Set([target.username, target.name].filter((label) => label && label !== 'Разговор'))];
  // The list may have been scrolled in a previous step; the target can be at
  // the very top even when the user found it "somewhere in the list".
  await scrollInbox(page, { reset: true });
  let missedClicks = 0;
  for (let attempt = 0; attempt < 18 && !cancelled(); attempt += 1) {
    if (attempt === 1) await scrollInbox(page, { reset: true });
    const found = await inboxRows(page, labels);
    if (found.ambiguous) return null;
    if (found.rows.length === 1) {
      if (cancelled()) return null;
      const [row] = found.rows;
      await page.mouse.click(row.x, row.y);
      await page.waitForURL((url) => threadRoute(url.href) !== null, { timeout: 10_000 }).catch(() => {});
      const route = threadRoute(page.url());
      if (route) return route;
      // A visible row that did not navigate is not found "below the fold";
      // retry the click once, then let the caller check the captured history
      // or ask the user to open the chat.
      missedClicks += 1;
      if (missedClicks >= 2) return null;
    } else if (attempt > 1 && attempt % 2 === 0) {
      // A long inbox renders rows lazily; walk the left pane down to reach them.
      await scrollInbox(page);
    }
    await page.waitForTimeout(1000);
  }
  return null;
}
