import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@fluentui/react-components';
import {
  ChevronLeft20Regular,
  ChevronRight20Regular,
} from '@fluentui/react-icons';

export interface TableColumn<T> {
  key: string;
  label: string;
  numeric?: boolean;
  render: (row: T) => ReactNode;
}

interface PagedDataTableProps<T> {
  rows: readonly T[];
  columns: readonly TableColumn<T>[];
  rowKey: (row: T) => string;
  caption: string;
  pageSize?: number;
}

/** Client-side table for bounded results. Message lists use the SQL-backed pager. */
export function PagedDataTable<T>({
  rows,
  columns,
  rowKey,
  caption,
  pageSize = 25,
}: PagedDataTableProps<T>) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [rows]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);
  const start = (current - 1) * pageSize;
  const visible = rows.slice(start, start + pageSize);

  return (
    <div className="paged-table">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={column.numeric ? 'numeric' : undefined}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={column.numeric ? 'numeric' : undefined}
                >
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {pages > 1 && (
        <nav className="pager" aria-label={`Страницы: ${caption}`}>
          <Button
            size="small"
            appearance="subtle"
            icon={<ChevronLeft20Regular />}
            disabled={current === 1}
            aria-label="Предыдущая страница"
            onClick={() => setPage(current - 1)}
          />
          <span>
            {start + 1}–{Math.min(start + pageSize, rows.length)} из{' '}
            {rows.length}
          </span>
          <Button
            size="small"
            appearance="subtle"
            icon={<ChevronRight20Regular />}
            disabled={current === pages}
            aria-label="Следующая страница"
            onClick={() => setPage(current + 1)}
          />
        </nav>
      )}
    </div>
  );
}
