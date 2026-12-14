import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AddDataMenu } from './AddDataMenu';
import { ActionMenu } from './ActionMenu';
import { I18nProvider } from '../i18n';

afterEach(cleanup);
it('Add data is a single button that opens the Instagram import popup directly', () => {
  const choose = vi.fn();
  render(
    <I18nProvider>
      <AddDataMenu onChoose={choose} />
    </I18nProvider>,
  );
  const button = screen.getByRole('button', { name: 'Добавить данные' });
  expect(button.querySelector('svg')).toBeNull();
  expect(button.textContent).not.toContain('HAR');
  expect(button.getAttribute('aria-haspopup')).toBeNull();
  fireEvent.click(button);
  expect(choose).toHaveBeenCalledWith('instagram');
  expect(screen.queryByRole('menu')).toBeNull();
});

it('supports keyboard navigation and Escape without executing an action', async () => {
  const action = vi.fn();
  render(
    <ActionMenu
      label="Действия"
      text="Действия"
      items={[
        { label: 'Один', onSelect: action },
        { label: 'Удалить', danger: true, separated: true, onSelect: action },
      ]}
    />,
  );
  const trigger = screen.getByRole('button', { name: 'Действия' });
  fireEvent.click(trigger);
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('menuitem', { name: 'Один' }),
    ),
  );
  fireEvent.keyDown(document.activeElement!, { key: 'End' });
  expect(document.activeElement).toBe(
    screen.getByRole('menuitem', { name: 'Удалить' }),
  );
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(action).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(trigger);
});
