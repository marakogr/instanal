import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '../../i18n';
import { native, type ReelDashboard, type ReelEntry, type ReelEstimate } from '../../data/native';
import { ReelsPanel } from './ReelsPanel';

vi.mock('../../data/native', () => ({
  native: {
    reelSettings: vi.fn(),
    saveReelSettings: vi.fn(),
    reelState: vi.fn(),
    reelRunState: vi.fn(),
    reelTools: vi.fn(),
    reelDashboard: vi.fn(),
    reelEntries: vi.fn(),
    reelSearch: vi.fn(),
    reelSemanticSearch: vi.fn(),
    reelEmbedStatus: vi.fn(),
    reelDownloadEmbedModel: vi.fn(),
    reelBuildEmbedIndex: vi.fn(),
    reelEstimate: vi.fn(),
    reelAnalyze: vi.fn(),
    reelPause: vi.fn(),
    reelResume: vi.fn(),
    reelStop: vi.fn(),
    reelDownload: vi.fn(),
    reelDownloadModel: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  window.localStorage.removeItem('instanal.reel-search-mode');
  vi.resetAllMocks();
});

const estimate: ReelEstimate = {
  reels: 3,
  total_reels: 12,
  already_processed: 9,
  pending_reels: 3,
  retry_reels: 1,
  limited: false,
  cost_per_reel_usd: 0.0003,
  expected_cost_usd: 0.0009,
  expected_seconds: 111,
  expected_bytes: 24_000_000,
  from_history: false,
};

const dashboard: ReelDashboard = {
  insights: {
    total: 20,
    processed: 14,
    with_topic: 12,
    insufficient: 2,
    failed: 1,
    unavailable: 1,
    pending: 4,
    cost_usd: 0.0042,
  },
  topic_share: [
    { topic: 'еда', reels_count: 6 },
    { topic: 'юмор_скетч', reels_count: 4 },
    { topic: 'кино_сериалы', reels_count: 1 },
    { topic: 'спорт', reels_count: 1 },
    { topic: 'музыка', reels_count: 1 },
  ],
  topic_by_month: [
    { topic: 'еда', month: '2026-12', reels_count: 6 },
    { topic: 'юмор_скетч', month: '2026-12', reels_count: 4 },
  ],
  topic_by_week: [
    { topic: 'еда', week: '2026-12-07', reels_count: 6 },
    { topic: 'юмор_скетч', week: '2026-12-07', reels_count: 4 },
  ],
  topic_response: [
    {
      topic: 'еда',
      sender: 'you',
      reels_count: 3,
      with_reaction: 2,
      with_reply: 1,
    },
    {
      topic: 'еда',
      sender: 'friend',
      reels_count: 3,
      with_reaction: 1,
      with_reply: 0,
    },
    {
      topic: 'юмор_скетч',
      sender: 'you',
      reels_count: 4,
      with_reaction: 3,
      with_reply: 2,
    },
    {
      topic: 'спорт',
      sender: 'you',
      reels_count: 1,
      with_reaction: 0,
      with_reply: 0,
    },
  ],
};

const entry: ReelEntry = {
  code: 'DEMO01',
  topic: 'еда',
  topics_secondary: ['юмор_скетч', 'кино_сериалы', 'спорт'],
  format: 'нарезка',
  tone: 'спокойный',
  summary: 'Быстрый ужин из трёх продуктов',
  hypothesis: 'Сохранить идею для вечера',
  confidence: 0.86,
  author: '@demo_author',
  status: 'ok',
  shared_at_ms: new Date(2026, 11, 10).getTime(),
};

function setup(overrides?: {
  dashboard?: ReelDashboard;
  estimate?: ReelEstimate;
}) {
  vi.mocked(native.reelSettings).mockResolvedValue({ enabled: true });
  vi.mocked(native.reelState).mockResolvedValue(null);
  vi.mocked(native.reelRunState).mockResolvedValue({ active: false, progress: null });
  vi.mocked(native.reelTools).mockResolvedValue({
    ytdlp: true,
    ffmpeg: true,
    whisper: true,
    model: true,
  });
  vi.mocked(native.reelDashboard).mockResolvedValue(overrides?.dashboard ?? dashboard);
  vi.mocked(native.reelEntries).mockImplementation((_conversation, _from, _to, topic) =>
    Promise.resolve(
      topic === 'юмор_скетч'
        ? [
            {
              ...entry,
              code: 'DEMO02',
              topic: 'юмор_скетч',
              summary: 'Скетч про очередь за кофе',
            },
          ]
        : [entry],
    ),
  );
  vi.mocked(native.reelSearch).mockResolvedValue([
    { ...entry, code: 'DEMO03', summary: 'Кот и коробка' },
  ]);
  vi.mocked(native.reelEmbedStatus).mockResolvedValue({
    model_present: false,
    indexed: 0,
    total: 0,
    built: false,
  });
  vi.mocked(native.reelSemanticSearch).mockResolvedValue([
    { ...entry, code: 'SEM01', summary: 'Семантический результат' },
  ]);
  vi.mocked(native.reelEstimate).mockResolvedValue(overrides?.estimate ?? estimate);
  vi.mocked(native.reelAnalyze).mockResolvedValue({
    total: 3,
    ok: 3,
    failed: 0,
    unavailable: 0,
    skipped: 9,
    cost_usd: 0.0009,
    input_tokens: 3000,
    output_tokens: 600,
    stop_reason: 'complete',
  });
  vi.mocked(native.reelDownload).mockResolvedValue('C:/reel.mp4');
}

describe('reel analysis panel', () => {
  it('shows the estimate and starts analysis for pending reels', async () => {
    setup();
    render(
      <I18nProvider>
        <ReelsPanel conversationId="demo-chat" friendName="Собеседник" timezone="UTC" />
      </I18nProvider>,
    );

    const toAnalyze = await screen.findByText('К анализу');
    await waitFor(() =>
      expect(toAnalyze.parentElement?.textContent).toContain('3'),
    );
    await waitFor(() =>
      expect(screen.getByText('Уже обработано').parentElement?.textContent).toContain('9'),
    );
    await waitFor(() =>
      expect(screen.getByText('Всего Reels').parentElement?.textContent).toContain('12'),
    );

    const start = screen.getByRole('button', { name: 'Запустить' });
    expect((start as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(start);
    await waitFor(() => expect(native.reelAnalyze).toHaveBeenCalledTimes(1));
    expect(native.reelAnalyze).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'demo-chat', scope: 'period' }),
      expect.any(Function),
    );
  });

  it('renders charts, humanized topics, response rows and opens a topic from the donut', async () => {
    setup();
    render(
      <I18nProvider>
        <ReelsPanel conversationId="demo-chat" friendName="Арина" timezone="UTC" />
      </I18nProvider>,
    );

    expect(await screen.findByText('О чём вам присылают')).toBeTruthy();
    expect(screen.getByText('Темы по неделям')).toBeTruthy();
    expect(screen.getByText('Отклик')).toBeTruthy();
    expect(screen.queryByText('Анализ Reels')).toBeNull();
    expect(
      screen.queryByText(
        'Графики кликабельные: нажмите на тему, чтобы открыть её Reels',
      ),
    ).toBeNull();
    expect(screen.queryByText(/Видео скачиваются/)).toBeNull();
    expect(screen.getAllByText('Юмор скетч').length).toBeGreaterThan(0);
    expect(screen.queryByText('юмор_скетч')).toBeNull();
    expect(await screen.findByText('Быстрый ужин из трёх продуктов')).toBeTruthy();
    expect(screen.queryByText(/уверенность/i)).toBeNull();
    expect(screen.queryByText('мало данных')).toBeNull();
    expect(document.querySelectorAll('.reel-response-group')).toHaveLength(2);

    const legend = document.querySelectorAll('.reel-donut-legend-row');
    expect(legend).toHaveLength(5);
    expect(legend[0]?.textContent).toContain('%');
    expect(legend[0]?.textContent).not.toContain('·');
    fireEvent.click(legend[1]!);
    await waitFor(() =>
      expect(native.reelEntries).toHaveBeenCalledWith(
        'demo-chat',
        expect.any(Number),
        expect.any(Number),
        'юмор_скетч',
        200,
      ),
    );
    expect(await screen.findByText('Скетч про очередь за кофе')).toBeTruthy();

    const chip = screen.getByRole('button', { name: 'Еда' });
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('false');

    const search = screen.getByLabelText('Поиск по темам, описаниям и расшифровкам');
    fireEvent.change(search, { target: { value: 'кот' } });
    await waitFor(() =>
      expect(native.reelSearch).toHaveBeenCalledWith(
        'demo-chat',
        expect.any(Number),
        expect.any(Number),
        'кот',
        100,
      ),
    );
    expect(await screen.findByText('Результаты поиска: 1')).toBeTruthy();
    expect(await screen.findByText('Кот и коробка')).toBeTruthy();
  });

  it('shows downloading state and a clear error when a reel cannot be downloaded', async () => {
    setup();
    let rejectDownload: (reason?: unknown) => void = () => {};
    vi.mocked(native.reelDownload).mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectDownload = reject;
        }),
    );
    render(
      <I18nProvider>
        <ReelsPanel conversationId="demo-chat" friendName="Арина" timezone="UTC" />
      </I18nProvider>,
    );

    const button = await screen.findByRole('button', { name: /Скачать: Еда/ });
    fireEvent.click(button);
    expect(button.textContent).toContain('Скачиваем…');
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      rejectDownload(new Error('reel_unavailable'));
    });
    expect(await screen.findByText('Reel недоступен')).toBeTruthy();
    await waitFor(() =>
      expect((button as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it('shows a notice instead of foreign progress and blocks starting while another chat runs', async () => {
    setup();
    vi.mocked(native.reelRunState).mockResolvedValue({ active: true, progress: null });
    render(
      <I18nProvider>
        <ReelsPanel conversationId="other-chat" friendName="Арина" timezone="UTC" />
      </I18nProvider>,
    );

    const start = await screen.findByRole('button', {
      name: 'Запустить',
    });
    expect((start as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText(/Идёт анализ/)).toBeNull();
    expect(screen.queryByText(/В запуске/)).toBeNull();
    expect(document.querySelector('.reel-progress-card')).toBeNull();
  });

  it('shows an empty state and a disabled start action before the first analysis', async () => {
    setup({
      estimate: {
        ...estimate,
        reels: 0,
        pending_reels: 0,
        retry_reels: 0,
        expected_cost_usd: 0,
      },
      dashboard: {
        ...dashboard,
        insights: {
          total: 12,
          processed: 0,
          with_topic: 0,
          insufficient: 0,
          failed: 0,
          unavailable: 0,
          pending: 12,
          cost_usd: 0,
        },
        topic_share: [],
        topic_by_month: [],
        topic_by_week: [],
        topic_response: [],
      },
    });
    render(
      <I18nProvider>
        <ReelsPanel conversationId="demo-chat" friendName="Арина" timezone="UTC" />
      </I18nProvider>,
    );

    expect(await screen.findByText('Пока нет разобранных Reels')).toBeTruthy();
    const start = screen.getByRole('button', { name: 'Запустить' });
    expect((start as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText(/Анализировать/)).toBeNull();
  });

  it('moves a newly selected topic to the top of the topic list', async () => {
    setup();
    render(
      <I18nProvider>
        <ReelsPanel conversationId="demo-chat" friendName="Арина" timezone="UTC" />
      </I18nProvider>,
    );

    expect(await screen.findByText('О чём вам присылают')).toBeTruthy();
    await waitFor(() =>
      expect(document.querySelectorAll('.reel-topic-item')).toHaveLength(2),
    );
    const labels = () =>
      Array.from(document.querySelectorAll('.reel-topic-item')).map(
        (node) => node.querySelector('.reel-topic-head span')?.textContent,
      );
    expect(labels()).toEqual(['Еда', 'Юмор скетч']);
    fireEvent.click(document.querySelectorAll('.reel-topic-item')[1]!);
    await waitFor(() => expect(labels()).toEqual(['Юмор скетч', 'Еда']));
    expect(
      document.querySelector('.reel-topic-item')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(await screen.findByText('Скетч про очередь за кофе')).toBeTruthy();
  });

  it('promotes each new topic to the top without reshuffling earlier topics', async () => {
    setup({
      dashboard: {
        ...dashboard,
        topic_share: [
          { topic: 'еда', reels_count: 6 },
          { topic: 'юмор_скетч', reels_count: 4 },
          { topic: 'спорт', reels_count: 3 },
          { topic: 'кино_сериалы', reels_count: 1 },
        ],
      },
    });
    render(
      <I18nProvider>
        <ReelsPanel conversationId="demo-chat" friendName="Арина" timezone="UTC" />
      </I18nProvider>,
    );

    expect(await screen.findByText('О чём вам присылают')).toBeTruthy();
    await waitFor(() =>
      expect(document.querySelectorAll('.reel-topic-item')).toHaveLength(3),
    );
    const labels = () =>
      Array.from(document.querySelectorAll('.reel-topic-item')).map(
        (node) => node.querySelector('.reel-topic-head span')?.textContent,
      );
    expect(labels()).toEqual(['Еда', 'Юмор скетч', 'Спорт']);
    fireEvent.click(document.querySelectorAll('.reel-topic-item')[2]!);
    await waitFor(() =>
      expect(labels()).toEqual(['Спорт', 'Еда', 'Юмор скетч']),
    );
    fireEvent.click(document.querySelectorAll('.reel-topic-item')[2]!);
    await waitFor(() =>
      expect(labels()).toEqual(['Юмор скетч', 'Спорт', 'Еда']),
    );
  });

  it('downloads the model, builds the index and runs semantic search', async () => {
    setup();
    vi.mocked(native.reelEmbedStatus)
      .mockResolvedValueOnce({
        model_present: false,
        indexed: 0,
        total: 2,
        built: false,
      })
      .mockResolvedValueOnce({
        model_present: true,
        indexed: 0,
        total: 2,
        built: false,
      })
      .mockResolvedValueOnce({
        model_present: true,
        indexed: 2,
        total: 2,
        built: true,
      });
    vi.mocked(native.reelDownloadEmbedModel).mockImplementation(async (onProgress) => {
      onProgress?.({ received: 50, total: 100 });
    });
    vi.mocked(native.reelBuildEmbedIndex).mockImplementation(
      async (_conversationId, onProgress) => {
        onProgress?.({ indexed: 1, total: 2, done: false });
        const done = { indexed: 2, total: 2, done: true };
        onProgress?.(done);
        return done;
      },
    );

    render(
      <I18nProvider>
        <ReelsPanel conversationId="demo-chat" friendName="Собеседник" timezone="UTC" />
      </I18nProvider>,
    );

    expect(await screen.findByText('О чём вам присылают')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Семантика' }));
    const download = await screen.findByRole('button', {
      name: 'Скачать модель поиска (~129 МБ)',
    });
    fireEvent.click(download);
    await waitFor(() =>
      expect(native.reelDownloadEmbedModel).toHaveBeenCalledTimes(1),
    );
    await waitFor(() =>
      expect(native.reelBuildEmbedIndex).toHaveBeenCalledWith(
        'demo-chat',
        expect.any(Function),
      ),
    );
    expect(await screen.findByText('Индекс готов: 2 Reels')).toBeTruthy();
    expect(native.reelEmbedStatus).toHaveBeenCalledWith('demo-chat');

    const search = await screen.findByLabelText(
      'Например: ролики про готовку или путешествия',
    );
    fireEvent.change(search, { target: { value: 'готовка' } });
    await waitFor(() =>
      expect(native.reelSemanticSearch).toHaveBeenCalledWith(
        'demo-chat',
        expect.any(Number),
        expect.any(Number),
        'готовка',
        30,
      ),
    );
    expect(await screen.findByText('Семантический результат')).toBeTruthy();
  });

  it('shows a chat-scoped index and lets an unbuilt chat start it', async () => {
    setup();
    vi.mocked(native.reelEmbedStatus)
      .mockResolvedValueOnce({
        model_present: true,
        indexed: 3,
        total: 3,
        built: false,
      })
      .mockResolvedValueOnce({
        model_present: true,
        indexed: 3,
        total: 3,
        built: true,
      });
    vi.mocked(native.reelBuildEmbedIndex).mockImplementation(
      async (_conversationId, onProgress) => {
        const done = { indexed: 3, total: 3, done: true };
        onProgress?.(done);
        return done;
      },
    );

    render(
      <I18nProvider>
        <ReelsPanel conversationId="chat-b" friendName="Собеседник" timezone="UTC" />
      </I18nProvider>,
    );

    expect(await screen.findByText('О чём вам присылают')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Семантика' }));
    expect(
      await screen.findByText('Индекс для этого чата ещё не строился.'),
    ).toBeTruthy();
    expect(native.reelEmbedStatus).toHaveBeenCalledWith('chat-b');
    const build = await screen.findByRole('button', {
      name: 'Построить индекс (3)',
    });
    fireEvent.click(build);
    await waitFor(() =>
      expect(native.reelBuildEmbedIndex).toHaveBeenCalledWith(
        'chat-b',
        expect.any(Function),
      ),
    );
    expect(await screen.findByText('Индекс готов: 3 Reels')).toBeTruthy();
  });
});
