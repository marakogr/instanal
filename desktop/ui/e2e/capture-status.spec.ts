import { expect, test } from '@playwright/test';

for (const width of [375, 1280]) {
  test(`status has no overlaps or horizontal overflow at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/e2e/fixtures/capture-status.html');
    await expect(page.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '64',
    );
    const layout = await page.locator('.capture-status').evaluate((element) => {
      const box = (selector: string) =>
        element.querySelector(selector)!.getBoundingClientRect();
      const ring = box('.capture-status__ring');
      const content = box('.capture-status__content');
      const heading = box('.capture-status__title');
      const period = box('.capture-status__period');
      return {
        separated: ring.bottom <= content.top,
        titleSeparate: heading.bottom <= period.top,
        fits: element.scrollWidth <= element.clientWidth,
      };
    });
    expect(layout).toEqual({
      separated: true,
      titleSeparate: true,
      fits: true,
    });
    await expect(page.locator('.capture-status__period')).toContainText(
      'Период:',
    );
    await expect(page.locator('.capture-status__text')).toHaveCount(0);
    const panel = await page.locator('.capture-status').boundingBox();
    const stop = await page
      .getByRole('button', { name: 'Остановить загрузку' })
      .boundingBox();
    expect(panel && stop && panel.y + panel.height <= stop.y).toBeTruthy();
    await page.screenshot({ path: `test-results/capture-status-${width}.png` });
  });
}

test('reduced motion disables the rotating indeterminate animation', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/e2e/fixtures/capture-status.html');
  await page
    .getByRole('progressbar')
    .evaluate((element) =>
      element.classList.add('capture-status__ring--waiting'),
    );
  expect(
    await page
      .locator('.capture-status__svg')
      .evaluate((element) => getComputedStyle(element).animationName),
  ).toBe('none');
});
