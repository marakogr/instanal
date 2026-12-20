import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COMPARISON_MAX_TIME_MS,
  comparisonReelBounds,
  type ComparisonBoundsEntry,
} from './profiles';

function entry(lastMs: number | null): ComparisonBoundsEntry {
  return { dashboard: { coverage: { last_ms: lastMs } } };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('comparison Reels period bounds', () => {
  it('uses an open range for all time', () => {
    expect(comparisonReelBounds(entry(null), 'all', 'UTC')).toEqual({
      from_ms: 0,
      to_ms: COMPARISON_MAX_TIME_MS,
    });
  });

  it('matches local month and year boundaries', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));

    expect(comparisonReelBounds(entry(null), 'month', 'Europe/Moscow')).toEqual(
      {
        from_ms: Date.UTC(2026, 4, 31, 21, 0, 0),
        to_ms: Date.UTC(2026, 5, 15, 20, 59, 59, 999),
      },
    );
    expect(comparisonReelBounds(entry(null), 'year', 'Europe/Moscow')).toEqual({
      from_ms: Date.UTC(2025, 11, 31, 21, 0, 0),
      to_ms: Date.UTC(2026, 5, 15, 20, 59, 59, 999),
    });
  });

  it('keeps the custom range inclusive across DST changes', () => {
    const bounds = comparisonReelBounds(
      entry(null),
      { custom: { from: '2026-03-08', through: '2026-03-08' } },
      'America/New_York',
    );
    expect(bounds).toEqual({
      from_ms: Date.UTC(2026, 2, 8, 5, 0, 0),
      to_ms: Date.UTC(2026, 2, 9, 3, 59, 59, 999),
    });
  });

  it('anchors last three months to the conversation latest local month', () => {
    expect(
      comparisonReelBounds(
        entry(Date.UTC(2026, 0, 15, 0, 30, 0)),
        'last3',
        'Europe/Moscow',
      ),
    ).toEqual({
      from_ms: Date.UTC(2025, 9, 31, 21, 0, 0),
      to_ms: COMPARISON_MAX_TIME_MS,
    });
    expect(
      comparisonReelBounds(
        entry(Date.UTC(2026, 0, 15, 0, 30, 0)),
        'last3',
        'UTC',
      ),
    ).toEqual({
      from_ms: Date.UTC(2025, 10, 1, 0, 0, 0),
      to_ms: COMPARISON_MAX_TIME_MS,
    });
    expect(comparisonReelBounds(entry(null), 'last3', 'UTC')).toEqual({
      from_ms: 0,
      to_ms: COMPARISON_MAX_TIME_MS,
    });
  });

  it('rejects invalid or reversed custom dates', () => {
    expect(
      comparisonReelBounds(
        entry(null),
        { custom: { from: '2026-02-30', through: '2026-03-01' } },
        'UTC',
      ),
    ).toBeNull();
    expect(
      comparisonReelBounds(
        entry(null),
        { custom: { from: '2026-03-02', through: '2026-03-01' } },
        'UTC',
      ),
    ).toBeNull();
  });
});
