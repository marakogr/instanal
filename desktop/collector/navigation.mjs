import { threadRoute } from './history.mjs';

export async function closeExtraBlankTabs(context, keep) {
  const extra = context.pages().filter((page) => page !== keep && page.url() === 'about:blank');
  await Promise.allSettled(extra.map((page) => page.close()));
}

export async function capturePage(context) {
  const pages = context.pages();
  const page = pages.find((candidate) => candidate.url().startsWith('https://www.instagram.com/'))
    ?? pages.find((candidate) => candidate.url() === 'about:blank')
    ?? await context.newPage();
  await closeExtraBlankTabs(context, page);
  return page;
}

// No source ID is ever turned into a guessed browser URL. Some Instagram
// versions render inbox rows as buttons, rather than /direct/t/... links.
export async function openChat(page, target, cancelled = () => false) {
  if (cancelled()) return null;
  if (target.route) {
    await page.goto(`https://www.instagram.com${target.route}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    return threadRoute(page.url()) === target.route ? target.route : null;
  }

  await page.goto('https://www.instagram.com/direct/inbox/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
  const labels = [...new Set([target.username, target.name].filter((label) => label && label !== 'Разговор'))];
  for (let attempt = 0; attempt < 10 && !cancelled(); attempt += 1) {
    for (const label of labels) {
      const matches = page.getByText(label, { exact: true });
      const candidates = [];
      const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
      for (let index = 0; index < await matches.count(); index += 1) {
        const candidate = matches.nth(index);
        const box = await candidate.boundingBox();
        // Only choose a unique, visible entry in the left inbox pane, not a
        // matching word in a message, right-hand profile card or hidden node.
        if (!box || box.width <= 0 || box.height <= 0 || box.x < 60 || box.x + box.width / 2 > size.width * 0.55
          || box.y < 0 || box.y + box.height > size.height) continue;
        const clickable = await candidate.evaluate((element) => Boolean(element.closest('a, button, [role="button"], [role="link"], [tabindex="0"]')));
        if (clickable) candidates.push(candidate);
      }
      if (candidates.length > 1) return null;
      if (candidates.length === 1 && !cancelled()) {
        await candidates[0].click({ timeout: 5000 });
        await page.waitForURL((url) => threadRoute(url.href) !== null, { timeout: 10_000 }).catch(() => {});
        return threadRoute(page.url());
      }
    }
    await page.waitForTimeout(1000);
  }
  return null;
}
