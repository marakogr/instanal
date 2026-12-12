import type { DashboardData, Granularity, Period } from '../../data/native';
import { granularityLabel, periodLabel } from '../../data/period';
import type { WidgetId } from '../dashboard/catalog';
import { buildWidgetModels } from '../dashboard/model';
import { svgChart, svgPie, pieLegend } from './charts';
import { escapeHtml, formatMonth } from './format';

export interface ReportInput {
  name: string;
  data: DashboardData;
  period: Period;
  granularity: Granularity;
  timezone: string;
  isGroup?: boolean;
  /** Widgets shown on the card. Omit to export the full catalog. */
  widgets?: readonly WidgetId[];
}

function stat(id: string, label: string, value: string, note = ''): string {
  return `<div class="card" data-widget="${id}"><div class="card-label">${escapeHtml(label)}</div><div class="card-value">${escapeHtml(value)}</div>${note ? `<div class="card-note">${escapeHtml(note)}</div>` : ''}</div>`;
}

export function buildReportFileStem(input: ReportInput): string {
  const safeName = input.name.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 40);
  const today = new Date().toISOString().slice(0, 10);
  return `instanal-${safeName || 'chat'}-${today}`;
}

export function buildReportHtml(input: ReportInput): string {
  const { data } = input;
  const period = periodLabel(input.period);
  const peakMonth = formatMonth(data.peak_month?.bucket ?? undefined);
  const generated = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  const visible = input.widgets ? new Set(input.widgets) : null;
  const models = buildWidgetModels({
    friendName: input.name,
    data,
    granularity: input.granularity,
    isGroup: input.isGroup,
  }).filter((model) => !visible || visible.has(model.id));

  const cards = models
    .filter((model) => model.kind === 'stat')
    .map((model) => stat(model.id, model.title, model.value, model.caption))
    .join('');

  const sections = models
    .filter((model) => model.kind !== 'stat')
    .map((model) => {
      if (model.kind === 'pie') {
        return `<section class="chart-block pie" data-widget="${model.id}">
    <h2>${escapeHtml(model.title)}</h2>
    ${svgPie(model)}
    <p class="legend">${pieLegend(model)}</p>
  </section>`;
      }
      const legend = model.series
        .map(
          (series, index) =>
            `<span><span class="dot" style="background:${['#3b82f6', '#ec4899', '#8b5cf6', '#f59e0b'][index % 4]}"></span>${escapeHtml(series.name)}</span>`,
        )
        .join('');
      return `<section class="chart-block${model.wide ? ' wide' : ''}" data-widget="${model.id}">
    <h2>${escapeHtml(model.title)}</h2>
    ${svgChart(model)}
    <p class="legend">${legend}</p>
  </section>`;
    })
    .join('');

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
  h1 { margin: 8px 0 6px; font-size: 28px; line-height: 1.2; }
  .meta { margin: 0 0 24px; color: #667085; font-size: 13px; }
  .stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 28px; }
  .card { padding: 14px 16px; border: 1px solid #e6e9f2; border-radius: 12px; background: #fbfcff; }
  .card-label { color: #6b7280; font-size: 10px; text-transform: uppercase; letter-spacing: .06em; }
  .card-value { margin-top: 4px; font-size: 28px; line-height: 1.1; font-weight: 700; font-variant-numeric: tabular-nums; }
  .card-note { margin-top: 3px; color: #8a93a6; font-size: 11px; }
  .charts { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; align-items: start; }
  .chart-block { min-width: 0; }
  .chart-block.wide { grid-column: 1 / -1; }
  h2 { margin: 26px 0 10px; font-size: 18px; }
  .legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 6px 0 0; color: #667085; font-size: 12px; }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; }
  svg { width: 100%; height: auto; display: block; }
  .axis { fill: #8a93a6; font-size: 10px; }
  .value { fill: #667085; font-size: 10px; }
  .pie-total { fill: #1f2430; font-size: 24px; font-weight: 700; }
  .pie svg { max-width: 220px; margin: 0 auto; }
  .empty { color: #8a93a6; font-size: 13px; }
  footer { margin-top: 30px; padding-top: 14px; border-top: 1px solid #e6e9f2; color: #8a93a6; font-size: 11px; line-height: 1.5; }
  @media (max-width: 700px) { main { margin: 12px; padding: 22px 18px; } .stats { grid-template-columns: 1fr 1fr; } .charts { grid-template-columns: 1fr; } }
  @media print { body { background: #fff; } main { box-shadow: none; margin: 0; max-width: none; } }
</style>
</head>
<body>
<main>
  <div class="eyebrow">Instanal · анализ чата</div>
  <h1>Анализ чата: ${escapeHtml(input.name)}</h1>
  <p class="meta">${escapeHtml(period)} · ${escapeHtml(granularityLabel(input.granularity))} · ${escapeHtml(input.timezone)}</p>
  <section class="stats">${cards}</section>
  <section class="charts">${sections}</section>
  <footer>
    Пик месяца: ${escapeHtml(peakMonth ?? '—')}. Сформировано ${escapeHtml(generated)}. Только агрегированные метрики: без текстов сообщений, имён и идентификаторов. Медиа не сохраняются — только ссылки и метаданные.
  </footer>
</main>
</body>
</html>`;
}
