import type { ChartWidgetModel, PieWidgetModel } from '../dashboard/model';
import { escapeHtml, formatNumber } from './format';

const COLORS = ['#3b82f6', '#ec4899', '#8b5cf6', '#f59e0b', '#10b981'];

function gridLines(
  max: number,
  left: number,
  right: number,
  top: number,
  plotHeight: number,
): string {
  return [0, 1, 2, 3, 4]
    .map((index) => {
      const y = top + (plotHeight * index) / 4;
      const value = Math.round((max * (4 - index)) / 4);
      return `<line x1="${left}" x2="${right}" y1="${y}" y2="${y}" stroke="#e6e9f2" stroke-width="1"/><text x="${left - 8}" y="${y + 4}" text-anchor="end" class="axis">${formatNumber(value)}</text>`;
    })
    .join('');
}

function xLabel(label: string, x: number, y: number): string {
  return `<text x="${x}" y="${y}" text-anchor="middle" class="axis">${escapeHtml(label)}</text>`;
}

export function svgChart(model: ChartWidgetModel): string {
  if (model.labels.length === 0)
    return '<p class="empty">Нет данных за выбранный период.</p>';

  const width = model.wide ? 900 : 560;
  const height = model.wide ? 320 : 280;
  const left = 46;
  const right = width - 18;
  const top = 18;
  const bottom = 44;
  const plotWidth = right - left;
  const plotHeight = height - top - bottom;
  const max = Math.max(
    1,
    ...model.series.flatMap((series) => series.values.map((value) => value)),
  );
  const stepEvery = Math.max(1, Math.ceil(model.labels.length / 12));
  const grid = gridLines(max, left, right, top, plotHeight);

  if (model.type === 'bar') {
    const group = plotWidth / model.labels.length;
    const bar = Math.min(22, Math.max(4, (group * 0.7) / model.series.length));
    const bars = model.labels
      .map((label, index) => {
        const center = left + group * index + group / 2;
        const labelText =
          index % stepEvery === 0 ? xLabel(label, center, height - 14) : '';
        const rects = model.series
          .map((series, seriesIndex) => {
            const value = series.values[index] ?? 0;
            const barHeight = (value / max) * plotHeight;
            const x =
              center - (bar * model.series.length) / 2 + bar * seriesIndex;
            return `<rect x="${x}" y="${top + plotHeight - barHeight}" width="${bar}" height="${barHeight}" rx="3" fill="${COLORS[seriesIndex % COLORS.length]}"/>`;
          })
          .join('');
        return `${rects}${labelText}`;
      })
      .join('');
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(model.title)}">${grid}${bars}</svg>`;
  }

  const group =
    model.labels.length > 1 ? plotWidth / (model.labels.length - 1) : 0;
  const lines = model.series
    .map((series, seriesIndex) => {
      const color = COLORS[seriesIndex % COLORS.length];
      if (model.labels.length === 1) {
        const value = series.values[0] ?? 0;
        const y = top + plotHeight - (value / max) * plotHeight;
        return `<circle cx="${left + plotWidth / 2}" cy="${y}" r="4" fill="${color}"/>`;
      }
      const points = series.values
        .map((value, index) => {
          const x = left + group * index;
          const y = top + plotHeight - (value / max) * plotHeight;
          return `${x},${y}`;
        })
        .join(' ');
      return `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    })
    .join('');
  const labels = model.labels
    .map((label, index) =>
      index % stepEvery === 0
        ? xLabel(label, left + group * index, height - 14)
        : '',
    )
    .join('');
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(model.title)}">${grid}${lines}${labels}</svg>`;
}

export function pieLegend(model: PieWidgetModel): string {
  const total = model.data.reduce((sum, point) => sum + point.value, 0);
  return model.data
    .map((point, index) => {
      const share = total === 0 ? 0 : Math.round((point.value / total) * 100);
      return `<span><span class="dot" style="background:${COLORS[index % COLORS.length]}"></span>${escapeHtml(point.name)} · ${formatNumber(point.value)} (${share}%)</span>`;
    })
    .join('');
}

export function svgPie(model: PieWidgetModel): string {
  const points = model.data.filter((point) => point.value > 0);
  if (points.length === 0)
    return '<p class="empty">Нет данных за выбранный период.</p>';
  const total = points.reduce((sum, point) => sum + point.value, 0);
  const radius = 68;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const slices = points
    .map((point, index) => {
      const length = (point.value / total) * circumference;
      const circle = `<circle cx="110" cy="110" r="${radius}" fill="none" stroke="${COLORS[index % COLORS.length]}" stroke-width="34" stroke-dasharray="${length} ${circumference - length}" stroke-dashoffset="${-offset}" transform="rotate(-90 110 110)"/>`;
      offset += length;
      return circle;
    })
    .join('');
  return `<svg viewBox="0 0 220 220" role="img" aria-label="${escapeHtml(model.title)}">${slices}<text x="110" y="106" text-anchor="middle" class="pie-total">${formatNumber(total)}</text><text x="110" y="124" text-anchor="middle" class="axis">${escapeHtml(model.unit)}</text></svg>`;
}
