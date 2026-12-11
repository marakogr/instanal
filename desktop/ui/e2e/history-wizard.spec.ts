import { expect, test } from '@playwright/test';

async function pick(page: import('@playwright/test').Page) {
  await page.goto('/e2e/fixtures/history-wizard.html');
  await page.getByRole('button', { name: 'Загрузить из браузера' }).click();
  await expect(page.getByText('Шаг 2 из 3')).toBeVisible();
}

for (const width of [375, 1280]) {
  test(`single-chat picker has a full-width blue enabled primary action at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 950 });
    await pick(page);
    await page.getByText('Арина', { exact: true }).click();
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(1);
    await expect(page.getByText('rezepov_v', { exact: true })).toHaveCount(1);
    await expect(page.getByText('Группа', { exact: true })).toBeVisible();
    const button = page.getByRole('button', { name: 'Загрузить 1 чат' });
    await expect(button).toBeEnabled();
    expect(
      await button.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      ),
    ).toBe('rgb(0, 149, 246)');
    expect(
      await button.evaluate((element) =>
        Math.abs(
          element.getBoundingClientRect().width -
            element.parentElement!.getBoundingClientRect().width,
        ),
      ),
    ).toBeLessThan(2);
    expect(
      await page
        .locator('.modal-surface')
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await page.getByRole('searchbox').fill('friend.12');
    await expect(page.getByRole('radio')).toHaveCount(1);
    await expect(page.getByText('Выбрано: 1 из 1')).toBeVisible();
    await page.getByRole('searchbox').fill('');
    await page.screenshot({ path: `test-results/history-picker-${width}.png` });
  });
}

test('actual wizard minimizes, pauses, resumes and opens statistics after completion', async ({
  page,
}) => {
  await pick(page);
  await page.getByText('Арина', { exact: true }).click();
  await page.getByRole('button', { name: 'Загрузить 1 чат' }).click();
  await expect(page.getByText('Шаг 3 из 3')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Закрыть', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Остановить загрузку' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Свернуть' })).toBeFocused();
  await page.getByRole('button', { name: 'Свернуть' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Открыть загрузку истории' }),
  ).toContainText('1%');
  await page.getByRole('button', { name: 'Открыть загрузку истории' }).click();
  await page.getByRole('button', { name: 'Остановить загрузку' }).click();
  await expect(
    page.getByRole('button', { name: 'Продолжить загрузку' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Сохранить загруженное' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Удалить загруженное' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Продолжить загрузку' }).click();
  await expect(page.getByRole('button', { name: 'Свернуть' })).toBeVisible();
  await page.screenshot({ path: 'test-results/history-loading.png' });
  await page.evaluate(() =>
    (
      window as unknown as { historyFixture: { finish: () => void } }
    ).historyFixture.finish(),
  );
  await expect(page.getByText('Готово', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Посмотреть статистику' }).click();
  await expect(
    page.getByRole('heading', { name: 'Статистика выбранного чата' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      (
        window as unknown as {
          historyFixture: { calls: { command: string; targets?: number }[] };
        }
      ).historyFixture.calls
        .filter((call) => call.command === 'collect_history')
        .map((call) => call.targets),
    ),
  ).toEqual([undefined, 1]);
});
