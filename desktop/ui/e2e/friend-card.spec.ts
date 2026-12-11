import { expect, test } from '@playwright/test';

test('conversation card shows stats, pies and graphs without helper banners', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Алексей', level: 1 }),
  ).toBeVisible();
  await expect(page.getByText('Демонстрационный режим')).toHaveCount(0);
  await expect(page.getByText('Локально. Без BI-сервера.')).toHaveCount(0);
  await expect(page.locator('.stat-block')).toHaveCount(4);
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(7);
  await expect(page.locator('canvas')).toHaveCount(7);
  await expect(
    page.getByRole('heading', { name: 'Ваши реакции по типам', level: 2 }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', {
      name: 'Реакции собеседника по типам',
      level: 2,
    }),
  ).toBeVisible();
  await page.getByText('Данные диаграммы', { exact: true }).first().click();
  await expect(page.getByRole('table').first()).toBeVisible();
  await page.screenshot({
    path: 'test-results/conversation-dark.png',
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test('friends are left-aligned with a nickname and can be searched', async ({
  page,
}) => {
  await page.goto('/');
  const maria = page.getByRole('button', { name: /Мария.*maria\.demo/ });
  await expect(maria).toBeVisible();
  await page.getByLabel('Поиск по чатам').fill('maria');
  await expect(maria).toBeVisible();
  await expect(page.getByRole('button', { name: /Алексей/ })).toHaveCount(0);
});

test('period and friend selection update every displayed value', async ({
  page,
}) => {
  await page.goto('/');
  const total = page
    .locator('.stat-block')
    .filter({ hasText: 'Reels за выбранный период' });
  await expect(total).toContainText('709');
  await page.getByLabel('Период').selectOption('custom');
  await page.getByLabel('С даты').fill('2026-09-01');
  await page.getByLabel('По дату').fill('2026-11-30');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(total).toContainText('415');
  await page.getByRole('button', { name: /Мария.*maria\.demo/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Мария', level: 1 }),
  ).toBeVisible();
  await expect(total).toContainText('649');
});

test('messages open as a chat tab with reactions and no system events', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Сообщения' }).click();
  await expect(page.getByRole('tab', { name: 'Обзор' })).toBeVisible();
  await expect(page.locator('.chat-bubble')).toHaveCount(18);
  await expect(page.getByText('18 из 18')).toBeVisible();
  await expect(page.locator('.chat-reaction').first()).toHaveText('❤');
  await expect(page.locator('.chat-system')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/chat-dark.png', fullPage: true });
  await page.getByRole('tab', { name: 'История загрузок' }).click();
  await expect(
    page.getByText('История загрузок доступна в установленном приложении.'),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'Обзор' }).click();
  await expect(
    page.getByRole('heading', { name: 'Алексей', level: 1 }),
  ).toBeVisible();
  const row = page.locator('.friend-row').first();
  await row.hover();
  await expect(
    row.getByRole('button', { name: 'Действия: Алексей' }),
  ).toBeVisible();
});

test('widget preferences persist and stay isolated per conversation', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.friend-row').first().hover();
  await page.getByRole('button', { name: 'Действия: Алексей' }).click();
  await page.getByRole('menuitem', { name: 'Настроить карточку' }).click();
  await page
    .getByRole('checkbox', { name: 'Всего Reels', exact: true })
    .uncheck();
  await page.getByRole('button', { name: 'Готово', exact: true }).click();
  await expect(page.getByText('Reels за выбранный период')).toHaveCount(0);
  await page.getByRole('button', { name: /Мария.*maria\.demo/ }).click();
  await expect(page.getByText('Reels за выбранный период')).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Алексей', level: 1 }),
  ).toBeVisible();
  await expect(page.getByText('Reels за выбранный период')).toHaveCount(0);
});

test('import dialog blurs the app and closes with the X button', async ({
  page,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Алексей', level: 1 }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Добавить данные' }).click();
  await page.getByRole('menuitem', { name: 'Из Instagram' }).click();
  await expect(
    page.getByText('Загрузка доступна в установленном приложении.'),
  ).toBeVisible();
  await expect(page.locator('.modal-surface')).toBeVisible();
  const blurred = await page
    .locator('.app-shell')
    .evaluate((element) => getComputedStyle(element).filter);
  expect(blurred).toContain('blur');
  await page.screenshot({
    path: 'test-results/import-dialog.png',
    fullPage: false,
  });
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(
    page.getByText('Загрузка доступна в установленном приложении.'),
  ).toHaveCount(0);
  const restored = await page
    .locator('.app-shell')
    .evaluate((element) => getComputedStyle(element).filter);
  expect(restored).toBe('none');
});

test('comparison mode selects friends and keeps its own widgets', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Сравнить друзей' }).click();
  await expect(
    page.getByRole('heading', { name: 'Сравнение друзей', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await expect(page.locator('canvas')).toHaveCount(3);
  await expect(
    page.getByRole('heading', { name: 'Динамика общения', level: 2 }),
  ).toBeVisible();
  await page.screenshot({
    path: 'test-results/comparison-dark.png',
    fullPage: true,
  });
  await page.getByRole('checkbox', { name: /Мария \(maria\.demo\)/ }).uncheck();
  await expect(page.getByText('Выберите минимум два разговора')).toBeVisible();
  await page.getByRole('checkbox', { name: /Мария \(maria\.demo\)/ }).check();
  await page.getByRole('button', { name: 'Настроить сравнение' }).click();
  await page
    .getByRole('checkbox', { name: 'Отклик на ваши Reels', exact: true })
    .uncheck();
  await page.getByRole('button', { name: 'Готово', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Отклик на ваши Reels', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole('table')).toBeVisible();
});

test('narrow layout stays usable without horizontal overflow', async ({
  page,
}) => {
  await page.goto('/');
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(page.getByPlaceholder('Поиск по чатам')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Добавить данные' }),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
});
