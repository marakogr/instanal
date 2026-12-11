import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { CaptureProgress } from '../../data/native';
import { CaptureStatus } from './CaptureStatus';

afterEach(cleanup);
const progress: CaptureProgress = {
  chat_index: 1,
  chat_total: 1,
  phase: 'loading',
  start_ms: new Date(2026, 11, 11).getTime(),
  oldest_ms: new Date(2026, 11, 5).getTime(),
  from_ms: new Date(2026, 0, 1).getTime(),
  percent: 1,
  reason: null,
  messages: 124,
};

it('shows the selected period once, the counter and the warning without duplicated ranges', () => {
  render(
    <CaptureStatus
      mode="history"
      progress={progress}
      chatName="Друг"
      untilMs={new Date(2026, 11, 11).getTime()}
    />,
  );
  expect(screen.getByText('Шаг 3 из 3')).toBeTruthy();
  expect(screen.getByText('Чат 1 из 1 · примерно 1%')).toBeTruthy();
  expect(screen.getByText('124')).toBeTruthy();
  expect(
    screen.getByText(/Период: 1 января 2026 г\. — 10 декабря 2026 г\./),
  ).toBeTruthy();
  expect(screen.queryByText(/Загружены сообщения/)).toBeNull();
  expect(screen.queryByText(/Сейчас:/)).toBeNull();
  expect(
    screen.getByText(/Не переключайте чаты в открытом браузере/),
  ).toBeTruthy();
  expect(screen.queryByText(/лимита времени/)).toBeNull();
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe(
    '1',
  );
});

it('keeps an opening collection indeterminate', () => {
  render(
    <CaptureStatus
      mode="history"
      progress={{ ...progress, phase: 'opening', percent: null }}
    />,
  );
  expect(screen.getByRole('progressbar').hasAttribute('aria-valuenow')).toBe(
    false,
  );
});

it('does not display 100% for a cancelled collection', () => {
  render(
    <CaptureStatus
      mode="history"
      progress={{
        ...progress,
        phase: 'partial',
        percent: 100,
        reason: 'cancelled',
      }}
    />,
  );
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe(
    '99',
  );
});

it('permits 100% only at a confirmed boundary', () => {
  render(
    <CaptureStatus
      mode="history"
      progress={{
        ...progress,
        phase: 'complete',
        percent: 100,
        reason: 'history_start',
      }}
    />,
  );
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe(
    '100',
  );
});
