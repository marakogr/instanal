import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeleteConversationDialog } from './DeleteConversationDialog';

afterEach(cleanup);
it('does not delete until explicitly confirmed and offers a safe cancel', async () => {
  const remove = vi.fn().mockResolvedValue(undefined);
  const change = vi.fn();
  render(
    <DeleteConversationDialog
      open
      name="Арина Демо"
      onDelete={remove}
      onOpenChange={change}
    />,
  );
  expect(
    screen.getByText('Удалить чат с Арина Демо из приложения?'),
  ).toBeTruthy();
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(change).toHaveBeenCalledWith(false);
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(remove).toHaveBeenCalledOnce());
});
