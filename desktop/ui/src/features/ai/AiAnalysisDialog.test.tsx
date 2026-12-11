import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AiAnalysisDialog } from './AiAnalysisDialog';
import { I18nProvider } from '../../i18n';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('cycles loading phrases while the provider is thinking', () => {
  vi.useFakeTimers();
  render(
    <I18nProvider>
      <AiAnalysisDialog
        open
        title="Анализ"
        onClose={() => {}}
        run={() => new Promise(() => {})}
      />
    </I18nProvider>,
  );
  expect(
    screen.getByText('Собираем метрики выбранного периода…'),
  ).toBeTruthy();
  act(() => {
    vi.advanceTimersByTime(2600);
  });
  expect(screen.getByText('Смотрим на ритм переписки…')).toBeTruthy();
  act(() => {
    vi.advanceTimersByTime(2600);
  });
  expect(screen.getByText('Сравниваем реакции и Reels…')).toBeTruthy();
  expect(screen.getByRole('status')).toBeTruthy();
});

it('shows the provider error detail in brackets', async () => {
  render(
    <I18nProvider>
      <AiAnalysisDialog
        open
        title="Анализ"
        onClose={() => {}}
        run={() => Promise.reject('ai_invalid_response: choices=0; finish=-')}
      />
    </I18nProvider>,
  );
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('неподдерживаемый ответ');
  expect(alert.textContent).toContain('choices=0; finish=-');
});
