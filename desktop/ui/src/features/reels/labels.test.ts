import { describe, expect, it } from 'vitest';

import type {
  ReelShareCount,
  ReelTopicResponse,
} from '../../data/native';
import {
  averageRate,
  buildDonutParts,
  buildResponseRows,
  buildTrendSeries,
  confidenceLevel,
  humanizeTopic,
  partialWeeks,
  responseRate,
  weeksBetween,
} from './labels';

describe('reel labels and chart helpers', () => {
  it('humanizes taxonomy keys without snake_case', () => {
    expect(humanizeTopic('юмор_скетч')).toBe('Юмор скетч');
    expect(humanizeTopic('IT_технологии')).toBe('IT технологии');
    expect(humanizeTopic('еда')).toBe('Еда');
  });

  it('groups donut shares into top four plus a rest pointing to the first collapsed topic', () => {
    const shares: ReelShareCount[] = [
      { topic: 'a', reels_count: 1 },
      { topic: 'b', reels_count: 5 },
      { topic: 'c', reels_count: 3 },
      { topic: 'd', reels_count: 2 },
      { topic: 'e', reels_count: 1 },
      { topic: 'f', reels_count: 1 },
    ];
    const { parts, total } = buildDonutParts(shares);
    expect(total).toBe(13);
    expect(parts.map((part) => (part.isRest ? 'rest' : part.label))).toEqual([
      'B',
      'C',
      'D',
      'A',
      'rest',
    ]);
    expect(parts[4]?.count).toBe(2);
    expect(parts[4]?.topic).toBe('e');
  });

  it('keeps at most five trend series across the selected weeks', () => {
    const rows = [];
    for (let index = 0; index < 6; index += 1) {
      rows.push({
        topic: `t${index}`,
        bucket: '2026-11-30',
        reels_count: index + 1,
      });
    }
    rows.push({ topic: 't5', bucket: '2026-12-07', reels_count: 5 });
    const series = buildTrendSeries(rows, ['2026-11-30', '2026-12-07']);
    expect(series).toHaveLength(5);
    expect(series[0]).toEqual({ topic: 't5', total: 11, values: [6, 5] });
    expect(series[1]).toEqual({ topic: 't4', total: 5, values: [5, 0] });
    expect(
      weeksBetween(
        Date.UTC(2026, 11, 2, 12),
        Date.UTC(2026, 11, 15, 12),
        'UTC',
      ),
    ).toEqual(['2026-11-30', '2026-12-07', '2026-12-14']);
  });

  it('marks the first and last touched weeks as partial in the chosen time zone', () => {
    const from = Date.UTC(2026, 11, 2, 12);
    const to = Date.UTC(2026, 11, 15, 12);
    const partial = partialWeeks(from, to, 'UTC');
    expect(partial.has('2026-11-30')).toBe(true);
    expect(partial.has('2026-12-14')).toBe(true);
    expect(partial.has('2026-12-07')).toBe(false);
    expect(
      partialWeeks(
        Date.UTC(2026, 11, 7),
        Date.UTC(2026, 11, 14) - 1,
        'UTC',
      ).size,
    ).toBe(0);
  });

  it('aggregates response rows by topic and sender', () => {
    const rows: ReelTopicResponse[] = [
      { topic: 'еда', sender: 'you', reels_count: 4, with_reaction: 2, with_reply: 1 },
      { topic: 'еда', sender: 'friend', reels_count: 4, with_reaction: 1, with_reply: 0 },
      { topic: 'спорт', sender: 'you', reels_count: 1, with_reaction: 1, with_reply: 0 },
    ];
    const grouped = buildResponseRows(rows);
    const food = grouped.find((row) => row.topic === 'еда')!;
    expect(food.totalReels).toBe(8);
    expect(responseRate(food, 'you', 'reaction')).toBe(50);
    expect(responseRate(food, 'friend', 'reply')).toBe(0);
    expect(averageRate(food, 'reaction')).toBe(38);
    expect(confidenceLevel(0.9)).toBe('high');
    expect(confidenceLevel(0.6)).toBe('medium');
    expect(confidenceLevel(0.2)).toBe('low');
    expect(confidenceLevel(null)).toBeNull();
  });
});
