import { describe, expect, it } from 'vitest';
import { defaultComparisonWidgets, sortComparisonWidgets } from './catalog';
import { readComparisonFriends, readComparisonWidgets } from './layout';

describe('comparison layout', () => {
  it('uses every widget by default', () => {
    expect(readComparisonWidgets(null)).toEqual(defaultComparisonWidgets);
    expect(defaultComparisonWidgets).toContain('compare.similarity');
  });
  it('keeps catalog order and drops unknown widgets', () => {
    expect(
      readComparisonWidgets(
        '["compare.table","unknown","compare.reels","compare.reels"]',
      ),
    ).toEqual(['compare.reels', 'compare.table']);
    expect(sortComparisonWidgets(['compare.records', 'compare.reels'])).toEqual(
      ['compare.reels', 'compare.records'],
    );
  });
  it('falls back safely for corrupt or empty selections', () => {
    expect(readComparisonWidgets('{')).toEqual(defaultComparisonWidgets);
    expect(readComparisonWidgets('[]')).toEqual(defaultComparisonWidgets);
    expect(readComparisonWidgets('{"a":1}')).toEqual(defaultComparisonWidgets);
  });
  it('keeps only real conversation ids for selected friends', () => {
    expect(readComparisonFriends('["a","",1,"b"]')).toEqual(['a', 'b']);
    expect(readComparisonFriends('null')).toEqual([]);
    expect(readComparisonFriends('{')).toEqual([]);
  });
});
