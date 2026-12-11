import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PeriodFilter } from './PeriodFilter';
import { I18nProvider } from '../i18n';

afterEach(cleanup);
it('does not apply an invalid or half-entered custom interval', () => {
  const change = vi.fn();
  render(
    <I18nProvider>
      <PeriodFilter value="all" onChange={change} timezone="UTC" />
    </I18nProvider>,
  );
  fireEvent.change(screen.getByLabelText('Период'), {
    target: { value: 'custom' },
  });
  expect(change).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('С даты'), {
    target: { value: '2026-11-01' },
  });
  fireEvent.change(screen.getByLabelText('По дату'), {
    target: { value: '2026-10-01' },
  });
  expect(
    (screen.getByRole('button', { name: 'Применить' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.change(screen.getByLabelText('По дату'), {
    target: { value: '2026-11-30' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }));
  expect(change).toHaveBeenCalledWith({
    custom: { from: '2026-11-01', through: '2026-11-30' },
  });
});
