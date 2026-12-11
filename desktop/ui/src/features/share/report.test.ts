import { describe, expect, it } from 'vitest';
import { demoDashboard } from '../friends/demo';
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
    expect(html).toContain('Активность по месяцам');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('Ник <script>');
  });

  it('creates a safe file stem', () => {
    const stem = buildReportFileStem(input());
    expect(stem).toMatch(/^instanal-/);
    expect(stem).not.toContain('/');
    expect(stem).not.toContain('\\');
  });
});
