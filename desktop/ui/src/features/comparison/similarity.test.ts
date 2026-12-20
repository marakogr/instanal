import { describe, expect, it } from 'vitest';
import type { ComparisonReelProfile } from '../../data/native';
import {
  REST_TOPIC,
  buildTopicSimilarity,
  type SimilarityEntry,
} from './similarity';

function profile(
  id: string,
  topics: readonly (readonly [string, number])[],
  total = 100,
): ComparisonReelProfile {
  const rows = topics.map(([topic, count]) => ({
    topic,
    reels_count: count,
  }));
  return {
    conversation_id: id,
    topics: rows,
    with_topic: rows.reduce((sum, item) => sum + item.reels_count, 0),
    total,
  };
}

const entries: SimilarityEntry[] = [
  { id: 'a', name: 'Алексей' },
  { id: 'b', name: 'Мария' },
  { id: 'c', name: 'Поездка' },
];

describe('topic similarity profiles', () => {
  it('builds topic shares, radar scale and cosine pairs', () => {
    const model = buildTopicSimilarity(
      entries,
      [
        profile('a', [
          ['еда', 80],
          ['музыка', 20],
        ]),
        profile('b', [
          ['еда', 20],
          ['музыка', 80],
        ]),
        profile('c', []),
      ],
      'Другие',
    );

    expect(model.axes).toEqual([
      { key: 'еда', label: 'Еда' },
      { key: 'музыка', label: 'Музыка' },
    ]);
    expect(model.axisMax).toBe(80);
    expect(model.series.map((item) => item.values)).toEqual([
      [80, 20],
      [20, 80],
    ]);
    expect(model.pairs).toHaveLength(1);
    expect(model.pairs[0]).toMatchObject({
      leftId: 'a',
      rightId: 'b',
      percent: 47,
    });
    expect(model.missing.map((item) => item.id)).toEqual(['c']);
  });

  it('groups extra topics into the rest axis and keeps shares at 100%', () => {
    const topics = Array.from({ length: 9 }, (_, index) => [
      `тема_${index + 1}`,
      9 - index,
    ]) as [string, number][];
    const model = buildTopicSimilarity(
      [entries[0]!],
      [profile('a', topics)],
      'Остальное',
      4,
    );

    expect(model.axes).toHaveLength(4);
    expect(model.axes.slice(0, 3).map((axis) => axis.key)).toEqual([
      'тема_1',
      'тема_2',
      'тема_3',
    ]);
    expect(model.axes[3]).toEqual({ key: REST_TOPIC, label: 'Остальное' });
    expect(model.series[0]?.values).toHaveLength(4);
    const sum = model.series[0]!.values.reduce(
      (total, value) => total + value,
      0,
    );
    expect(Math.abs(sum - 100)).toBeLessThan(0.5);
  });

  it('scores identical profiles 100% and disjoint profiles 0%', () => {
    const model = buildTopicSimilarity(
      entries,
      [
        profile('a', [
          ['спорт', 50],
          ['еда', 50],
        ]),
        profile('b', [
          ['еда', 25],
          ['спорт', 25],
        ]),
        profile('c', [['музыка', 100]]),
      ],
      'Другие',
    );

    const ab = model.pairs.find(
      (pair) => pair.leftId === 'a' && pair.rightId === 'b',
    );
    expect(ab?.percent).toBe(100);
    const ac = model.pairs.find(
      (pair) => pair.leftId === 'a' && pair.rightId === 'c',
    );
    expect(ac?.percent).toBe(0);
    expect(model.pairs[0]?.percent).toBe(100);
  });

  it('returns an empty model when no profile has topics', () => {
    const model = buildTopicSimilarity(entries, [profile('a', [])], 'Другие');
    expect(model.axes).toEqual([]);
    expect(model.series).toEqual([]);
    expect(model.pairs).toEqual([]);
    expect(model.missing).toHaveLength(3);
  });
});
