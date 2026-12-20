import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { demoConversations } from '../features/friends/demo';
import { AppShell, sidebarCollapsedKey } from './AppShell';

const noop = () => {};

function renderShell(onSelect: (id: string) => void = noop) {
  render(
    <I18nProvider>
      <AppShell
        conversations={demoConversations}
        selectedId={demoConversations[0]!.id}
        onSelect={onSelect}
        onImport={noop}
        onSettings={noop}
        onUpdate={noop}
        onCustomize={noop}
        onDelete={noop}
        onCompare={noop}
        onComparisonCustomize={noop}
        compareActive={false}
      >
        <p>Контент</p>
      </AppShell>
    </I18nProvider>,
  );
}

beforeEach(() => {
  localStorage.removeItem(sidebarCollapsedKey);
});

afterEach(cleanup);

it('collapses and expands the sidebar with persisted state', () => {
  renderShell();
  const shell = document.querySelector('.app-shell');
  expect(shell?.classList.contains('app-shell--collapsed')).toBe(false);

  const collapse = screen.getByRole('button', { name: 'Свернуть меню' });
  expect(collapse.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(collapse);

  expect(shell?.classList.contains('app-shell--collapsed')).toBe(true);
  expect(localStorage.getItem(sidebarCollapsedKey)).toBe('1');
  const expand = screen.getByRole('button', { name: 'Развернуть меню' });
  expect(expand.getAttribute('aria-expanded')).toBe('false');

  fireEvent.click(expand);
  expect(shell?.classList.contains('app-shell--collapsed')).toBe(false);
  expect(localStorage.getItem(sidebarCollapsedKey)).toBe('0');
});

it('restores the collapsed state and keeps friend selection working', () => {
  localStorage.setItem(sidebarCollapsedKey, '1');
  const onSelect = vi.fn();
  renderShell(onSelect);

  expect(
    document
      .querySelector('.app-shell')
      ?.classList.contains('app-shell--collapsed'),
  ).toBe(true);
  fireEvent.click(
    screen.getByRole('button', { name: 'Алексей (alexey.demo)' }),
  );
  expect(onSelect).toHaveBeenCalledWith('demo-alex');
});
