import { describe, expect, it } from 'vitest';
import { demoDashboard } from '../friends/demo';
import { widgetCatalog } from '../dashboard/catalog';
import {
  buildReportFileStem,
  buildReportHtml,
  type ReportInput,
} from './report';

function input(): ReportInput {
  const data = demoDashboard('demo-alex', 'all', 'Europe/Moscow', 'month');
  if (!data) throw new Error('demo data is missing');
  return {
    name: 'Ник <script>',
    data,
    period: 'all',
    granularity: 'month',
    timezone: 'Europe/Moscow',
  };
}

describe('share report', () => {
  it('builds a self-contained HTML report without scripts', () => {
    const html = buildReportHtml(input());
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<svg');
    expect(html).toContain('Динамика Reels');
    expect(html).toContain('Активность по дням недели');
    expect(html).toContain('Активность по часам');
    expect(html).toContain('Кто отправляет Reels');
    expect(html).toContain('Ваши реакции по типам');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('Ник <script>');
  });

  it('exports only the widgets that are shown on the card', () => {
    const html = buildReportHtml({
      ...input(),
      widgets: ['reels.total', 'reels.timeline'],
    });
    expect(html).toContain('Динамика Reels');
    expect(html).not.toContain('Активность по часам');
    expect(html).not.toContain('Кто отправляет Reels');
  });

  it('automatically includes every widget from the catalog', () => {
    const html = buildReportHtml(input());
    for (const widget of widgetCatalog) {
      expect(html).toContain(`data-widget="${widget.id}"`);
    }
  });

  it('creates a safe file stem', () => {
    const stem = buildReportFileStem(input());
    expect(stem).toMatch(/^instanal-/);
    expect(stem).not.toContain('/');
    expect(stem).not.toContain('\\');
  });
});
