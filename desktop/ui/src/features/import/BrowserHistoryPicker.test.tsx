import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserHistoryPicker,
  historySelection,
  LoadReport,
} from './BrowserHistoryPicker';
import { presetDates } from './history-period';

afterEach(cleanup);
const chats = [
  { route: '/direct/t/1/', name: 'Первый', username: 'first' },
  {
    route: null,
    source_id: 'opaque',
    name: 'rezepov_v',
    username: 'rezepov_v',
  },
  { route: '/direct/t/3/', name: 'Друзья', is_group: true },
];

describe('single-chat picker', () => {
  it('uses local inclusive calendar days and rejects multiple chats and invalid dates', () => {
    expect(historySelection([chats[0]!], '2026-01-01', '2026-01-02')).toEqual({
      targets: [chats[0]],
      from_ms: new Date(2026, 0, 1).getTime(),
      until_ms: new Date(2026, 0, 3).getTime(),
    });
    expect(
      historySelection(chats.slice(0, 2), '2026-01-01', '2026-01-02'),
    ).toBeNull();
    expect(
      historySelection([chats[0]!], '2026-02-30', '2026-03-02'),
    ).toBeNull();
    expect(
      historySelection([chats[0]!], '2026-01-03', '2026-01-02'),
    ).toBeNull();
    expect(presetDates('year', new Date(2026, 11, 11))).toEqual({
      from: '2026-01-01',
      through: '2026-12-11',
    });
    expect(presetDates('month', new Date(2026, 11, 11)).from).toBe(
      '2026-12-01',
    );
    expect(
      historySelection([chats[0]!], '1970-01-01', '2026-12-11')?.from_ms,
    ).toBeGreaterThanOrEqual(0);
  });

  it('makes the whole row selectable and replaces the previous single choice', () => {
    const onLoad = vi.fn();
    render(<BrowserHistoryPicker chats={chats} busy={false} onLoad={onLoad} />);
    expect(
      (
        screen.getByRole('button', {
          name: 'Загрузить чат',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByText('Первый'));
    fireEvent.click(screen.getByText('rezepov_v'));
    expect(
      screen
        .getAllByRole('radio')
        .filter((element) => (element as HTMLInputElement).checked),
    ).toHaveLength(1);
    expect(screen.getByText('Выбрано: 1 из 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Загрузить 1 чат' }));
    expect(onLoad.mock.calls[0]?.[0].targets).toEqual([chats[1]]);
    expect(screen.queryByRole('button', { name: /Выбрать все/ })).toBeNull();
  });

  it('searches without losing selection, avoids duplicated names and marks groups', () => {
    render(
      <BrowserHistoryPicker chats={chats} busy={false} onLoad={vi.fn()} />,
    );
    expect(screen.getAllByText('rezepov_v')).toHaveLength(1);
    expect(screen.getByText('Группа')).toBeTruthy();
    fireEvent.click(screen.getByText('Первый'));
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'rezepov' },
    });
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    expect(screen.getByText('Выбрано: 1 из 1')).toBeTruthy();
  });

  it('exposes custom fields and places the browser warning next to the primary action', () => {
    render(
      <BrowserHistoryPicker chats={chats} busy={false} onLoad={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Свой период' }));
    expect(screen.getByLabelText('С даты')).toBeTruthy();
    expect(screen.getByLabelText('По дату включительно')).toBeTruthy();
    expect(screen.getByText(/Не переключайте в нём чаты/)).toBeTruthy();
    expect(screen.queryByText(/UTC/)).toBeNull();
  });

  it('never labels an idle collection complete', () => {
    render(
      <LoadReport
        chats={chats}
        outcomes={[
          {
            target_key: '/direct/t/1/',
            source_id: null,
            reason: 'stalled',
            messages: 20,
          },
        ]}
      />,
    );
    expect(screen.getByText(/полнота не подтверждена/)).toBeTruthy();
  });
});
