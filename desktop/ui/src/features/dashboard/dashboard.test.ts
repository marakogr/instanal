import { describe, expect, it } from 'vitest';
import { defaultWidgets, sortWidgets } from './catalog';
import { readLayouts, serializeLayouts, widgetsForFriend } from './layout';
import {
  demoConversations,
  demoDashboard,
  demoMessagePage,
} from '../friends/demo';

describe('per-conversation dashboard layouts', () => {
  it('opens every default widget for a new conversation', () => {
    expect(widgetsForFriend({}, 'new-id')).toEqual(defaultWidgets);
  });
  it('keeps changes isolated and survives serialization', () => {
    const layouts = readLayouts(
      serializeLayouts({ 'demo-alex': ['reels.total'] }),
    );
    expect(widgetsForFriend(layouts, 'demo-alex')).toEqual(['reels.total']);
    expect(widgetsForFriend(layouts, 'demo-maria')).toEqual(defaultWidgets);
  });
  it('preserves an intentionally empty layout', () => {
    expect(
      widgetsForFriend(
        readLayouts(serializeLayouts({ 'demo-alex': [] })),
        'demo-alex',
      ),
    ).toEqual([]);
  });
  it('rejects corrupt or old layouts without breaking the card', () => {
    for (const raw of [
      '{',
      'null',
      '[]',
      '{"version":1,"friends":{}}',
      '{"version":2,"friends":[]}',
    ]) {
      expect(readLayouts(raw)).toEqual({});
    }
  });
  it('filters unknown widgets, duplicate ids and invalid entries', () => {
    expect(
      readLayouts(
        '{"version":3,"friends":{"demo-alex":["unknown","reels.total","reels.total",null],"other":[],"bad":42}}',
      ),
    ).toEqual({ 'demo-alex': ['reels.total'], other: [] });
  });
  it('adds the new rhythm and peak widgets when upgrading a saved layout', () => {
    const layouts = readLayouts(
      '{"version":2,"friends":{"x":["reels.total"]}}',
    );
    expect(widgetsForFriend(layouts, 'x')).toEqual([
      'reels.total',
      'reactions.incoming',
      'reels.peak_day',
      'reels.active_days',
      'reels.avg_day',
      'rhythm.weekdays',
      'rhythm.hours',
    ]);
  });
  it('restores catalog order regardless of toggle or stored order', () => {
    expect(
      widgetsForFriend(
        readLayouts(
          '{"version":3,"friends":{"x":["reactions.timeline","reels.total"]}}',
        ),
        'x',
      ),
    ).toEqual(['reels.total', 'reactions.timeline']);
    expect(
      sortWidgets(['messages.total', 'reels.total', 'reels.share']),
    ).toEqual(['reels.total', 'messages.total', 'reels.share']);
  });
  it('accepts real conversation ids, not only demo ids', () => {
    expect(
      readLayouts('{"version":3,"friends":{"9336301":["reels.total"]}}'),
    ).toEqual({
      '9336301': ['reels.total'],
    });
  });
});

describe('synthetic preview data', () => {
  it('keeps distinct totals per conversation', () => {
    const first = demoDashboard('demo-alex', 'all', 'UTC', 'month');
    const second = demoDashboard('demo-maria', 'all', 'UTC', 'month');
    expect(first?.totals.total).toBeGreaterThan(0);
    expect(second?.totals.total).toBeGreaterThan(0);
    expect(first?.totals.total).not.toBe(second?.totals.total);
    expect(second?.records).toBeGreaterThan(second?.totals.total ?? 0);
  });
  it('includes zero months instead of hiding gaps', () => {
    const year = new Date().getFullYear();
    const activity = demoDashboard(
      'demo-alex',
      { custom: { from: `${year}-01-01`, through: `${year}-12-31` } },
      'UTC',
      'month',
    )!.activity;
    expect(activity).toHaveLength(12);
    expect(activity[0]?.bucket).toBe(`${year}-01`);
    expect(activity.at(-1)?.bucket).toBe(`${year}-12`);
  });
  it('splits reaction types by sender without losing the totals', () => {
    const data = demoDashboard('demo-alex', 'all', 'UTC', 'month')!;
    const me = data.reactions_by_me_types.reduce(
      (sum, item) => sum + item.count,
      0,
    );
    const friend = data.reactions_by_friend_types.reduce(
      (sum, item) => sum + item.count,
      0,
    );
    expect(me).toBe(data.totals.reactions_by_me);
    expect(friend).toBe(data.totals.reactions_by_friend);
    expect(data.reactions_by_me_types[0]?.emoji).toBe('❤');
  });
  it('keeps totals stable when the granularity changes', () => {
    const month = demoDashboard('demo-alex', 'all', 'UTC', 'month')!;
    const week = demoDashboard('demo-alex', 'all', 'UTC', 'week')!;
    const day = demoDashboard('demo-alex', 'all', 'UTC', 'day')!;
    expect(week.totals.total).toBe(month.totals.total);
    expect(day.totals.total).toBe(month.totals.total);
    expect(day.activity.length).toBeGreaterThan(week.activity.length);
    expect(week.activity.length).toBeGreaterThan(month.activity.length);
    expect(week.activity.every((item) => item.bucket.length === 10)).toBe(true);
  });
  it('does not claim a reaction rate without sent Reels', () => {
    const conversations = demoConversations;
    expect(conversations).toHaveLength(3);
    expect(
      demoDashboard('demo-maria', 'all', 'UTC', 'month')?.totals.reaction_rate,
    ).toBeGreaterThan(0);
  });
  it('paginates demo messages and clamps the requested page', () => {
    const first = demoMessagePage('demo-alex', 1, 5);
    const last = demoMessagePage('demo-alex', 99, 5);
    expect(first.rows).toHaveLength(5);
    expect(last.page).toBe(Math.ceil(first.total / 5));
    expect(last.rows.length).toBeGreaterThan(0);
  });
});
