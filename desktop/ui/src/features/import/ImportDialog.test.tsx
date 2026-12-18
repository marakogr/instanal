import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { ImportDialog } from './ImportDialog';
import {
  native,
  type BrowserCapture,
  type CaptureProgress,
} from '../../data/native';

vi.mock('../../data/native', () => ({
  isDesktop: () => true,
  native: {
    collectHistory: vi.fn(),
    stopCollect: vi.fn(),
    pauseCollect: vi.fn(),
    resumeCollect: vi.fn(),
    discardPreview: vi.fn(),
    importSelected: vi.fn(),
  },
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const preview = {
  conversations: [
    {
      id: 'opaque',
      name: 'Друг',
      username: 'friend',
      owner_id: 'me',
      is_group: false,
      participants: {},
      records: 20,
      importable: true,
    },
  ],
  rejected_records: 0,
  rejected_responses: 0,
  duplicate_records: 0,
};
const discovered: BrowserCapture = { chats: [], preview, outcomes: [] };
const complete: BrowserCapture = {
  chats: [],
  preview,
  outcomes: [
    {
      target_key: 'source:opaque',
      source_id: 'opaque',
      reason: 'date_reached',
      messages: 20,
    },
  ],
  messages: 18,
  first_ms: new Date(2026, 0, 1).getTime(),
  last_ms: new Date(2026, 11, 11).getTime(),
};

function setup() {
  let finish: (value: BrowserCapture) => void = () => {};
  let update: (value: CaptureProgress) => void = () => {};
  vi.mocked(native.collectHistory)
    .mockResolvedValueOnce(discovered)
    .mockImplementationOnce(
      (_, onProgress) =>
        new Promise((resolve) => {
          finish = resolve;
          update = onProgress ?? (() => {});
        }),
    );
  vi.mocked(native.importSelected).mockResolvedValue({
    added: 18,
    updated: 0,
    unchanged: 0,
    conversations: 1,
  });
  const imported = vi.fn();
  const stats = vi.fn();
  function Host() {
    const [open, setOpen] = useState(true);
    return (
      <ImportDialog
        open={open}
        onOpenChange={setOpen}
        onImported={imported}
        onViewStatistics={stats}
      />
    );
  }
  render(<Host />);
  return {
    finish: (value: BrowserCapture) => finish(value),
    update: () =>
      update({
        chat_index: 1,
        chat_total: 1,
        phase: 'loading',
        start_ms: 1000,
        oldest_ms: 500,
        from_ms: 0,
        percent: 50,
        reason: null,
        messages: 18,
      }),
    imported,
    stats,
  };
}

async function start() {
  fireEvent.click(
    screen.getByRole('button', { name: 'Загрузить из браузера' }),
  );
  await screen.findByRole('radio');
  fireEvent.click(screen.getByText('Друг'));
  fireEvent.click(screen.getByRole('button', { name: 'Загрузить 1 чат' }));
  await screen.findByRole('button', { name: 'Остановить загрузку' });
}

describe('history wizard', () => {
  it('keeps the date planner even when no anchor links were discovered and provides Back', async () => {
    setup();
    fireEvent.click(
      screen.getByRole('button', { name: 'Загрузить из браузера' }),
    );
    await screen.findByText('Шаг 2 из 3');
    expect(screen.getByRole('button', { name: 'Год' })).toBeTruthy();
    expect(screen.getByRole('radio')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByText('Шаг 1 из 3')).toBeTruthy();
  });

  it('minimizes without stopping, restores the same progress and automatically saves a completed chat', async () => {
    const flow = setup();
    await start();
    act(flow.update);
    expect(screen.queryByRole('button', { name: 'Закрыть' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Свернуть' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Открыть загрузку истории' })
        .textContent,
    ).toContain('50%');
    expect(native.stopCollect).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: 'Открыть загрузку истории' }),
    );
    expect(screen.getByText('50%')).toBeTruthy();
    await act(async () => flow.finish(complete));
    await screen.findByText('Готово');
    expect(
      screen.getByRole('button', { name: 'Посмотреть статистику' })
        .parentElement?.className,
    ).toContain('history-loading-actions--row');
    expect(native.collectHistory).toHaveBeenCalledTimes(2);
    expect(native.importSelected).toHaveBeenCalledWith(['opaque']);
    expect(flow.imported).toHaveBeenCalledOnce();
    fireEvent.click(
      screen.getByRole('button', { name: 'Посмотреть статистику' }),
    );
    expect(flow.stats).toHaveBeenCalledWith('opaque');
  });

  it('pauses first and resumes the same collector without discarding messages', async () => {
    setup();
    await start();
    fireEvent.click(
      screen.getByRole('button', { name: 'Остановить загрузку' }),
    );
    await screen.findByRole('button', { name: 'Продолжить загрузку' });
    expect(native.pauseCollect).toHaveBeenCalledOnce();
    expect(native.stopCollect).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Сохранить загруженное' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Удалить загруженное' }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Продолжить загрузку' }),
    );
    await screen.findByRole('button', { name: 'Свернуть' });
    expect(native.resumeCollect).toHaveBeenCalledOnce();
    expect(native.collectHistory).toHaveBeenCalledTimes(2);
  });

  it('saves a partial collection only after the explicit save choice', async () => {
    const flow = setup();
    await start();
    vi.mocked(native.stopCollect).mockImplementation(async () =>
      flow.finish({
        ...complete,
        outcomes: [{ ...complete.outcomes[0]!, reason: 'cancelled' }],
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Остановить загрузку' }),
    );
    await screen.findByRole('button', { name: 'Сохранить загруженное' });
    expect(native.importSelected).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: 'Сохранить загруженное' }),
    );
    await screen.findByText('Сохранена часть истории');
    expect(native.importSelected).toHaveBeenCalledOnce();
  });

  it('discards only the pending capture and never imports it', async () => {
    const flow = setup();
    await start();
    vi.mocked(native.stopCollect).mockImplementation(async () =>
      flow.finish({
        ...complete,
        outcomes: [{ ...complete.outcomes[0]!, reason: 'cancelled' }],
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Остановить загрузку' }),
    );
    await screen.findByRole('button', { name: 'Удалить загруженное' });
    fireEvent.click(
      screen.getByRole('button', { name: 'Удалить загруженное' }),
    );
    await screen.findByText('Шаг 2 из 3');
    expect(native.discardPreview).toHaveBeenCalledOnce();
    expect(native.importSelected).not.toHaveBeenCalled();
  });

  it('explains a busy database and keeps the captured history for retry', async () => {
    const flow = setup();
    await start();
    await act(async () =>
      flow.finish({
        ...complete,
        outcomes: [{ ...complete.outcomes[0]!, reason: 'cancelled' }],
      }),
    );
    await screen.findByText('Загрузка завершена не полностью');
    vi.mocked(native.importSelected).mockRejectedValueOnce(
      new Error('database_error'),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Сохранить загруженное' }),
    );
    expect(
      await screen.findByText(/База данных занята другим действием/),
    ).toBeTruthy();
    expect(screen.getByText('Загрузка завершена не полностью')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Сохранить загруженное' }),
    ).toBeTruthy();
  });

  it('does not claim data was collected when the collector fails', async () => {
    setup();
    fireEvent.click(
      screen.getByRole('button', { name: 'Загрузить из браузера' }),
    );
    await screen.findByRole('radio');
    fireEvent.click(screen.getByText('Друг'));
    vi.mocked(native.collectHistory).mockReset();
    vi.mocked(native.collectHistory).mockRejectedValueOnce(
      new Error('collector_failed'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Загрузить 1 чат' }));
    expect(await screen.findByText('Загрузка истории не удалась')).toBeTruthy();
    expect(screen.queryByText('Собранное не пропало. Выберите, что с ним сделать.')).toBeNull();
    expect(
      await screen.findByText(
        'Сборщик истории завершился с ошибкой. Ранее сохранённые сообщения не затронуты — попробуйте повторить загрузку.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Повторить загрузку' }),
    ).toBeTruthy();
  });

  it('does not auto-save a rate-limited result or claim full success', async () => {
    const flow = setup();
    await start();
    await act(async () =>
      flow.finish({
        ...complete,
        outcomes: [{ ...complete.outcomes[0]!, reason: 'rate_limited' }],
      }),
    );
    await screen.findByText('Загрузка завершена не полностью');
    expect(native.importSelected).not.toHaveBeenCalled();
    expect(screen.queryByText('Готово')).toBeNull();
  });

  it('names a login checkpoint instead of blaming the period and offers a retry', async () => {
    const flow = setup();
    await start();
    await act(async () =>
      flow.finish({
        chats: [],
        preview: null,
        outcomes: [
          {
            target_key: 'route:/direct/t/123/',
            source_id: null,
            reason: 'login_required',
            messages: 0,
          },
        ],
      }),
    );
    await screen.findByText(/Instagram запросил вход или код подтверждения/);
    expect(screen.queryByText(/В выбранном периоде пока нет/)).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Повторить загрузку' }),
    ).toBeTruthy();
  });

  it('does not auto-save if completion races with the user choosing to stop', async () => {
    const flow = setup();
    await start();
    fireEvent.click(
      screen.getByRole('button', { name: 'Остановить загрузку' }),
    );
    await screen.findByRole('button', { name: 'Продолжить загрузку' });
    await act(async () => flow.finish(complete));
    expect(native.importSelected).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Сохранить загруженное' }),
    ).toBeTruthy();
  });

  it('a late pause acknowledgement cannot replace the completed review with a dead loading screen', async () => {
    const flow = setup();
    await start();
    let acknowledge: () => void = () => {};
    vi.mocked(native.pauseCollect).mockImplementation(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Остановить загрузку' }),
    );
    await act(async () => flow.finish(complete));
    await screen.findByText('Сообщения готовы к сохранению');
    await act(async () => acknowledge());
    expect(screen.getByText('Сообщения готовы к сохранению')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Продолжить загрузку' }),
    ).toBeNull();
  });
});
