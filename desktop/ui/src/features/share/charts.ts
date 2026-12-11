import type { DashboardData, ReactionType } from '../../data/native';
import { escapeHtml, formatNumber, RU_MONTHS } from './format';

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function monthBuckets(data: DashboardData) {
  const buckets = new Map<string, { sent: number; received: number }>();
  for (const item of data.activity) {
    const key = item.bucket.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(key)) continue;
    const current = buckets.get(key) ?? { sent: 0, received: 0 };
    current.sent += item.sent;
    current.received += item.received;
    buckets.set(key, current);
  }
  return [...buckets.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .slice(-12);
}

export function svgActivity(data: DashboardData): string {
  const buckets = monthBuckets(data);
  if (buckets.length === 0) {
    return '<p class="empty">Нет данных об активности за выбранный период.</p>';
  }
  const width = 900;
  const height = 280;
  const left = 42;
  const right = 18;
  const top = 18;
  const bottom = 38;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const max = Math.max(
    1,
    ...buckets.flatMap(([, value]) => [value.sent, value.received]),
  );
  const group = plotWidth / buckets.length;
  const bar = Math.min(18, Math.max(5, group / 3));
  const grid = [0, 1, 2, 3, 4]
    .map((index) => {
      const y = top + (plotHeight * index) / 4;
      const value = Math.round((max * (4 - index)) / 4);
      return `<line x1="${left}" x2="${width - right}" y1="${y}" y2="${y}" stroke="#e6e9f2" stroke-width="1"/><text x="${left - 8}" y="${y + 4}" text-anchor="end" class="axis">${formatNumber(value)}</text>`;
    })
    .join('');
  const bars = buckets
    .map(([key, value], index) => {
      const x = left + group * index + group / 2;
      const sentHeight = (value.sent / max) * plotHeight;
      const receivedHeight = (value.received / max) * plotHeight;
      const label = RU_MONTHS[Number(key.slice(5, 7)) - 1] ?? key;
      return [
        `<rect x="${x - bar - 1}" y="${top + plotHeight - sentHeight}" width="${bar}" height="${sentHeight}" rx="3" fill="#3b82f6"/>`,
        `<rect x="${x + 1}" y="${top + plotHeight - receivedHeight}" width="${bar}" height="${receivedHeight}" rx="3" fill="#ec4899"/>`,
        `<text x="${x}" y="${height - 14}" text-anchor="middle" class="axis">${escapeHtml(label)}</text>`,
      ].join('');
    })
    .join('');
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Активность по месяцам">${grid}${bars}</svg>`;
}

export function svgWeekdays(data: DashboardData): string {
  const weekdays = data.weekdays;
  if (!weekdays || weekdays.length === 0) {
    return '<p class="empty">Нет разбивки по дням недели.</p>';
  }
  const width = 420;
  const height = 220;
  const left = 34;
  const right = 10;
  const top = 12;
  const bottom = 30;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const values = weekdays.map((item) => item.sent + item.received);
  const max = Math.max(1, ...values);
  const step = plotWidth / values.length;
  const bar = Math.min(28, step * 0.55);
  const bars = values
    .map((value, index) => {
      const x = left + step * index + step / 2;
      const barHeight = (value / max) * plotHeight;
      return [
        `<rect x="${x - bar / 2}" y="${top + plotHeight - barHeight}" width="${bar}" height="${barHeight}" rx="3" fill="#8b5cf6"/>`,
        `<text x="${x}" y="${height - 10}" text-anchor="middle" class="axis">${WEEKDAYS[index] ?? ''}</text>`,
        `<text x="${x}" y="${top + plotHeight - barHeight - 5}" text-anchor="middle" class="value">${value || ''}</text>`,
      ].join('');
    })
    .join('');
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Активность по дням недели">${bars}</svg>`;
}

function reactionRows(
  owner: ReactionType[],
  friend: ReactionType[],
): { emoji: string; owner: number; friend: number }[] {
  const merged = new Map<string, { owner: number; friend: number }>();
  const add = (items: ReactionType[], side: 'owner' | 'friend') => {
    for (const item of items) {
      const current = merged.get(item.emoji) ?? { owner: 0, friend: 0 };
      current[side] += item.count;
      merged.set(item.emoji, current);
    }
  };
  add(owner, 'owner');
  add(friend, 'friend');
  return [...merged.entries()]
    .map(([emoji, value]) => ({ emoji, ...value }))
    .sort(
      (left, right) => right.owner + right.friend - (left.owner + left.friend),
    )
    .slice(0, 5);
}

export function svgReactions(data: DashboardData): string {
  const rows = reactionRows(
    data.reactions_by_me_types,
    data.reactions_by_friend_types,
  );
  if (rows.length === 0) {
    return '<p class="empty">Реакций за выбранный период нет.</p>';
  }
  const width = 420;
  const rowHeight = 34;
  const height = rows.length * rowHeight + 24;
  const labelWidth = 54;
  const plotWidth = width - labelWidth - 60;
  const max = Math.max(1, ...rows.flatMap((row) => [row.owner, row.friend]));
  const body = rows
    .map((row, index) => {
      const y = 12 + index * rowHeight;
      const ownerWidth = (row.owner / max) * plotWidth;
      const friendWidth = (row.friend / max) * plotWidth;
      return [
        `<text x="0" y="${y + 12}" class="emoji">${escapeHtml(row.emoji)}</text>`,
        `<rect x="${labelWidth}" y="${y}" width="${ownerWidth}" height="9" rx="4" fill="#3b82f6"/>`,
        `<text x="${labelWidth + ownerWidth + 6}" y="${y + 8}" class="value">${row.owner}</text>`,
        `<rect x="${labelWidth}" y="${y + 13}" width="${friendWidth}" height="9" rx="4" fill="#ec4899"/>`,
        `<text x="${labelWidth + friendWidth + 6}" y="${y + 21}" class="value">${row.friend}</text>`,
      ].join('');
    })
    .join('');
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Реакции по участникам">${body}</svg>`;
}
