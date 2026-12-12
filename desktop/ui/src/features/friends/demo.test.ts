import { describe, expect, it } from 'vitest';
import { demoConversations, demoDashboard, demoMessagePage } from './demo';

describe('synthetic demo data', () => {
  it('covers a full year of monthly buckets for every chat', () => {
    for (const conversation of demoConversations) {
      const data = demoDashboard(
        conversation.id,
        'all',
        'Europe/Moscow',
        'month',
      );
      expect(data, conversation.id).toBeDefined();
      expect(data!.activity.length, conversation.id).toBe(12);
      expect(data!.totals.total, conversation.id).toBeGreaterThan(0);
      expect(data!.coverage.first_ms, conversation.id).not.toBeNull();
      expect(data!.coverage.last_ms, conversation.id).not.toBeNull();
    }
  });

  it('includes a group chat with invented participants', () => {
    const group = demoConversations.find((item) => item.is_group === true);
    expect(group).toBeDefined();
    expect(Object.keys(group!.participants).length).toBeGreaterThan(1);
    expect(group!.name).toBe('Поездка в Казань');
  });

  it('paginates synthetic messages and keeps sender names in groups', () => {
    const page = demoMessagePage('demo-trip', 1, 10);
    expect(page.rows.length).toBeGreaterThan(0);
    expect(page.rows.length).toBeLessThanOrEqual(10);
    expect(page.total).toBeGreaterThan(page.rows.length);
    expect(
      page.rows.every(
        (row) => row.text !== null && row.sender_id.startsWith('demo-'),
      ),
    ).toBe(true);
  });
});
