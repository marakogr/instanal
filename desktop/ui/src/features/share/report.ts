import type { DashboardData, Granularity, Period } from '../../data/native';
import { granularityLabel, periodLabel } from '../../data/period';
import { svgActivity, svgReactions, svgWeekdays } from './charts';
import {
  escapeHtml,
  formatDay,
  formatMonth,
  formatNumber,
  formatPercent,
} from './format';

export interface ReportInput {
  name: string;
  data: DashboardData;
  period: Period;
  granularity: Granularity;
  timezone: string;
}

function stat(label: string, value: string, note = ''): string {
  return `<div class="card"><div class="card-label">${escapeHtml(label)}</div><div class="card-value">${escapeHtml(value)}</div>${note ? `<div class="card-note">${escapeHtml(note)}</div>` : ''}</div>`;
}

export function buildReportFileStem(input: ReportInput): string {
  const safeName = input.name.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 40);
  const today = new Date().toISOString().slice(0, 10);
  return `instanal-${safeName || 'chat'}-${today}`;
}

export function buildReportHtml(input: ReportInput): string {
  const { data } = input;
  const period = periodLabel(input.period);
  const peakDay = formatDay(data.peak_day?.date);
  const peakMonth = formatMonth(data.peak_month?.bucket);
  const total = data.totals.total;
  const active = data.totals.active_days;
  const avg = data.totals.avg_per_active_day;
  const cards = [
    stat('Reels', formatNumber(total), period),
    stat(
      'Активных дней',
      active ? formatNumber(active) : '—',
      data.totals.covered_days
        ? `из ${formatNumber(data.totals.covered_days)} дней покрытия`
        : '',
    ),
    stat(
      'В среднем',
      avg == null ? '—' : avg.toFixed(1),
      'Reels в активный день',
    ),
    stat(
      'Реакция на входящие',
      formatPercent(data.totals.reaction_rate_incoming),
      'ваш отклик',
    ),
    stat(
      'Реакция на исходящие',
      formatPercent(data.totals.reaction_rate),
      'отклик собеседника',
    ),
    stat('Пик дня', peakDay ?? '—'),
  ].join('');
  const generated = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(`Анализ чата: ${input.name}`)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f3f5fa; color: #1f2430; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }
  main { max-width: 980px; margin: 24px auto; padding: 34px 40px 28px; background: #fff; border-radius: 18px; box-shadow: 0 10px 40px rgba(31,36,48,.08); }
  .eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #6b7280; }
  h1 { margin: 8px 0 6px; font-size: 30px; line-height: 1.2; }
  .meta { margin: 0 0 24px; color: #667085; font-size: 13px; }
  .stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 28px; }
  .card { padding: 14px 16px; border: 1px solid #e6e9f2; border-radius: 12px; background: #fbfcff; }
  .card-label { color: #6b7280; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; }
  .card-value { margin-top: 4px; font-size: 24px; font-weight: 700; }
  .card-note { margin-top: 2px; color: #8a93a6; font-size: 11px; }
  h2 { margin: 26px 0 10px; font-size: 18px; }
  .legend { display: flex; gap: 18px; margin: 6px 0 0; color: #667085; font-size: 12px; }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; align-items: start; }
  svg { width: 100%; height: auto; display: block; }
  .axis { fill: #8a93a6; font-size: 10px; }
  .value { fill: #667085; font-size: 10px; }
  .emoji { font-size: 16px; }
  .empty { color: #8a93a6; font-size: 13px; }
  footer { margin-top: 30px; padding-top: 14px; border-top: 1px solid #e6e9f2; color: #8a93a6; font-size: 11px; line-height: 1.5; }
  @media (max-width: 700px) { main { margin: 12px; padding: 22px 18px; } .stats { grid-template-columns: 1fr 1fr; } .two { grid-template-columns: 1fr; } }
  @media print { body { background: #fff; } main { box-shadow: none; margin: 0; max-width: none; } }
</style>
</head>
<body>
<main>
  <div class="eyebrow">Instanal · анализ чата</div>
  <h1>Анализ чата: ${escapeHtml(input.name)}</h1>
  <p class="meta">${escapeHtml(period)} · ${escapeHtml(granularityLabel(input.granularity))} · ${escapeHtml(input.timezone)}</p>
  <section class="stats">${cards}</section>
  <section>
    <h2>Активность по месяцам</h2>
    ${svgActivity(data)}
    <p class="legend"><span><span class="dot" style="background:#3b82f6"></span>Отправлено</span><span><span class="dot" style="background:#ec4899"></span>Получено</span></p>
  </section>
  <section class="two">
    <div>
      <h2>Дни недели</h2>
      ${svgWeekdays(data)}
    </div>
    <div>
      <h2>Реакции</h2>
      ${svgReactions(data)}
      <p class="legend"><span><span class="dot" style="background:#3b82f6"></span>Вы</span><span><span class="dot" style="background:#ec4899"></span>Собеседник</span></p>
    </div>
  </section>
  <footer>
    Пик месяца: ${escapeHtml(peakMonth ?? '—')}. Сформировано ${escapeHtml(generated)}. Только агрегированные метрики: без текстов сообщений, имён и идентификаторов. Медиа не сохраняются — только ссылки и метаданные.
  </footer>
</main>
</body>
</html>`;
}
