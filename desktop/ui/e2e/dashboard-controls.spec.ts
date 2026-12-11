import { expect, test, type Page } from '@playwright/test';

async function commands(page: Page, command: string) {
  return page.evaluate(
    (name) =>
      (
        window as unknown as {
          dashboardFixture: { calls: { command: string; args: unknown }[] };
        }
      ).dashboardFixture.calls.filter((call) => call.command === name),
    command,
  );
}

test('sidebar order, icon-free Add data, source selection and empty-state action', async ({
  page,
}) => {
  await page.goto('/e2e/fixtures/dashboard.html');
  await expect(
    page.getByRole('heading', { name: 'Арина Демо', level: 1 }),
  ).toBeVisible();
  await expect(page.getByPlaceholder('Поиск по чатам')).toBeVisible();
  const sidebar = page.locator('.sidebar');
  expect(
    await sidebar
      .getByText('Чаты', { exact: true })
      .evaluate((element) => getComputedStyle(element).color),
  ).toBe('rgb(168, 168, 168)');
  const add = sidebar.getByRole('button', { name: 'Добавить данные' });
  await expect(add.locator('svg')).toHaveCount(1);
  await expect(add).not.toContainText('Добавить данные');
  await expect(add).not.toContainText('HAR');
  const order = await sidebar.evaluate((element) =>
    [
      '.brand',
      '.search',
      '.sidebar-primary-actions',
      '.friend-nav',
      '.sidebar-footer',
    ].map(
      (selector) =>
        element.querySelector(selector)!.getBoundingClientRect().top,
    ),
  );
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // Row actions stay hidden until the row is hovered or focused.
  const row = sidebar.locator('.friend-row').first();
  const rowMenu = row.getByRole('button', { name: /Действия:/ });
  expect(
    await rowMenu.evaluate(
      (element) =>
        getComputedStyle(element.closest('.friend-row__menu')!).opacity,
    ),
  ).toBe('0');
  await row.hover();
  await expect
    .poll(
      () =>
        rowMenu.evaluate(
          (element) =>
            getComputedStyle(element.closest('.friend-row__menu')!).opacity,
        ),
      { timeout: 2000 },
    )
    .toBe('1');
  await add.click();
  await page.getByRole('menuitem', { name: 'Из файла', exact: true }).click();
  await expect.poll(() => commands(page, 'choose_har')).toHaveLength(1);
  expect(await commands(page, 'collect_history')).toHaveLength(0);
  await page.goto('/e2e/fixtures/dashboard.html?empty');
  await expect(
    page
      .locator('.empty-state')
      .getByRole('button', { name: 'Добавить данные' }),
  ).toBeVisible();
});

test('delete exists only inside the menu, Cancel is safe and confirmation deletes the exact chat', async ({
  page,
}) => {
  await page.goto('/e2e/fixtures/dashboard.html');
  await expect(
    page.getByRole('button', { name: 'Удалить разговор' }),
  ).toHaveCount(0);
  const row = page.locator('.friend-row').first();
  await row.hover();
  await row.getByRole('button', { name: /Действия:/ }).click();
  await expect(
    page.getByRole('menuitem', { name: 'Обновить историю' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await row.hover();
  await row.getByRole('button', { name: /Действия:/ }).click();
  await expect(page.getByRole('separator')).toBeVisible();
  const remove = page.getByRole('menuitem', { name: 'Удалить чат' });
  expect(
    await remove.evaluate((element) => getComputedStyle(element).color),
  ).toBe('rgb(237, 73, 86)');
  await remove.click();
  await expect(
    page.getByText('Удалить чат с Арина Демо из приложения?'),
  ).toBeVisible();
  expect(await commands(page, 'delete_conversation')).toHaveLength(0);
  await page.getByRole('button', { name: 'Отмена', exact: true }).click();
  expect(await commands(page, 'delete_conversation')).toHaveLength(0);
  await row.hover();
  await row.getByRole('button', { name: /Действия:/ }).click();
  await page.getByRole('menuitem', { name: 'Удалить чат' }).click();
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Дмитрий Демо', level: 1 }),
  ).toBeVisible();
  expect((await commands(page, 'delete_conversation'))[0]?.args).toEqual({
    id: 'synthetic-arina',
  });
});

test('timezone is in settings, periods reach the backend and upload-history filters are hidden', async ({
  page,
}) => {
  await page.goto('/e2e/fixtures/dashboard.html');
  await expect(
    page.getByRole('heading', { name: 'Арина Демо', level: 1 }),
  ).toBeVisible();
  await expect(page.getByLabel('Часовой пояс')).toHaveCount(0);
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.getByLabel('Часовой пояс').selectOption('UTC');
  await page.getByRole('button', { name: 'Готово', exact: true }).click();
  expect(
    await page.evaluate(() => localStorage.getItem('instanal.timezone')),
  ).toBe('UTC');
  await page.getByLabel('Период', { exact: true }).selectOption('custom');
  await page.getByLabel('С даты').fill('2026-09-01');
  await page.getByLabel('По дату').fill('2026-11-30');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect
    .poll(async () => (await commands(page, 'get_dashboard')).at(-1)?.args)
    .toEqual({
      id: 'synthetic-arina',
      period: { custom: { from: '2026-09-01', through: '2026-11-30' } },
      timezone: 'UTC',
      granularity: 'week',
    });
  await page.getByLabel('Гранулярность').selectOption('day');
  await expect
    .poll(async () => (await commands(page, 'get_dashboard')).at(-1)?.args)
    .toMatchObject({ granularity: 'day' });
  await expect(
    page.getByRole('heading', { name: 'Реакции по дням', level: 2 }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem('instanal.granularity')),
  ).toBe('day');
  await page.getByLabel('Гранулярность').selectOption('month');
  await expect
    .poll(async () => (await commands(page, 'get_dashboard')).at(-1)?.args)
    .toMatchObject({ granularity: 'month' });
  await page.getByRole('tab', { name: 'История загрузок' }).click();
  await expect(page.getByLabel('Период', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Сравнить друзей' }).click();
  await expect(
    page.getByRole('button', { name: 'Сравнить друзей' }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(page.getByLabel('Период', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Часовой пояс')).toHaveCount(0);
});

test('settings keep the footer visible while only the content scrolls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 620, height: 800 });
  await page.goto('/e2e/fixtures/dashboard.html');
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  const actions = page.locator('.modal-actions');
  await expect(actions.getByRole('button', { name: 'Готово' })).toBeVisible();
  const before = await actions.boundingBox();
  await page
    .locator('.modal-content')
    .evaluate((element) => (element.scrollTop = element.scrollHeight));
  const after = await actions.boundingBox();
  expect(after?.y).toBe(before?.y);
  const surface = await page.locator('.modal-surface').boundingBox();
  expect((after?.y ?? 0) + (after?.height ?? 0)).toBeLessThanOrEqual(
    (surface?.y ?? 0) + (surface?.height ?? 0) + 1,
  );
  await page.screenshot({ path: 'test-results/settings-footer.png' });
});

test('AI analysis opens the Analysis tab, renders markdown and keeps a list', async ({
  page,
}) => {
  await page.goto('/e2e/fixtures/dashboard.html');
  await expect(
    page.getByRole('button', { name: 'Проанализировать' }),
  ).toHaveCount(0);
  await page.goto('/e2e/fixtures/dashboard.html?ai');
  await page.getByRole('button', { name: 'Проанализировать' }).click();
  await expect(page.getByRole('tab', { name: 'Анализ' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(
    page.getByRole('heading', { name: 'Наблюдения' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'источник' }),
  ).toHaveAttribute('href', 'https://example.com');
  await expect(page.locator('.ai-meta')).toContainText('deepseek-v4.1-flash');
  expect(await page.getByRole('dialog').count()).toBe(0);
  await page.screenshot({ path: 'test-results/analysis-tab.png', fullPage: false });

  await page.getByRole('button', { name: /К списку/ }).click();
  await expect(page.getByText('История анализов')).toBeVisible();
  await expect(page.locator('.analysis-table tbody tr')).toHaveCount(1);
  await expect(
    page.locator('.analysis-table').getByText(/open_code_go/),
  ).toBeVisible();
  await page.locator('.analysis-open').first().click();
  await expect(
    page.getByRole('heading', { name: 'Наблюдения' }),
  ).toBeVisible();
});

test('comparison analysis uses its own Analysis tab', async ({ page }) => {
  await page.goto('/e2e/fixtures/dashboard.html?ai');
  await page.getByRole('button', { name: 'Сравнить друзей' }).click();
  await page.getByRole('button', { name: 'Проанализировать' }).click();
  await expect(page.getByRole('tab', { name: 'Анализ' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(
    page.getByRole('heading', { name: 'Наблюдения' }),
  ).toBeVisible();
});

test('settings expose AI provider form without returning a stored key', async ({
  page,
}) => {
  await page.goto('/e2e/fixtures/dashboard.html');
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'ИИ-ассистент' }),
  ).toBeVisible();
  await expect(page.getByLabel('Провайдер')).toHaveValue('open_ai');
  await page.getByLabel('Провайдер').selectOption('yandex');
  await expect(page.getByLabel('Идентификатор каталога')).toBeVisible();
  const key = page.getByLabel('Ключ API');
  expect(await key.getAttribute('type')).toBe('password');
  expect(await key.inputValue()).toBe('');
});

test('Update history preselects the current chat and shows a background avatar ring', async ({
  page,
}) => {
  await page.goto('/e2e/fixtures/dashboard.html');
  const row = page.locator('.friend-row').first();
  await row.hover();
  await row.getByRole('button', { name: /Действия:/ }).click();
  await page.getByRole('menuitem', { name: 'Обновить историю' }).click();
  const chosen = page.getByRole('radio', { checked: true });
  await expect(chosen).toHaveCount(1);
  await expect(chosen).toHaveValue('source:synthetic-arina');
  await page.getByRole('button', { name: 'Загрузить 1 чат' }).click();
  await expect(page.getByText('Шаг 3 из 3')).toBeVisible();
  await page.getByRole('button', { name: 'Свернуть' }).click();
  const ring = page
    .locator('.friend-nav')
    .getByRole('progressbar', { name: 'Загрузка истории: Арина Демо' });
  await expect(ring).toHaveAttribute('aria-valuenow', '42');
  await row.hover();
  await row.getByRole('button', { name: /Действия:/ }).click();
  await expect(
    page.getByRole('menuitem', { name: 'Удалить чат' }),
  ).toBeDisabled();
  expect(await commands(page, 'delete_conversation')).toHaveLength(0);
});
