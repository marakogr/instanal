import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(cleanup);
import { PagedDataTable } from './PagedDataTable';

const rows = Array.from({ length: 1000 }, (_, index) => ({
  id: String(index),
  label: `Строка ${index + 1}`,
  value: index * 2,
}));

describe('PagedDataTable', () => {
  it('renders only one page even for thousands of rows', () => {
    render(
      <PagedDataTable
        rows={rows}
        rowKey={(row) => row.id}
        caption="Большие данные"
        columns={[
          { key: 'label', label: 'Период', render: (row) => row.label },
          {
            key: 'value',
            label: 'Значение',
            numeric: true,
            render: (row) => row.value,
          },
        ]}
      />,
    );
    expect(screen.getAllByRole('row')).toHaveLength(26);
    expect(screen.getByText('1–25 из 1000')).toBeTruthy();
    expect(screen.queryByText('Строка 26')).toBeNull();
  });

  it('moves between pages and disables edges', () => {
    render(
      <PagedDataTable
        rows={rows.slice(0, 60)}
        rowKey={(row) => row.id}
        caption="Страницы"
        pageSize={25}
        columns={[
          { key: 'label', label: 'Период', render: (row) => row.label },
        ]}
      />,
    );
    const previous = screen.getByRole('button', {
      name: 'Предыдущая страница',
    });
    expect((previous as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Следующая страница' }));
    expect(screen.getByText('26–50 из 60')).toBeTruthy();
    const table = screen.getByRole('table');
    expect(within(table).queryByText('Строка 26')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Следующая страница' }));
    expect(screen.getByText('51–60 из 60')).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: 'Следующая страница',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});
