import type {
  ConversationSummary,
  DashboardData,
  Granularity,
  Message,
  MessagePage,
  Period,
  ReactionType,
} from '../../data/native';
import { dayInZone } from '../../app/timezones';

type Bucket = DashboardData['activity'][number];
const FIELDS = [
  'sent',
  'received',
  'reactions_by_me',
  'reactions_by_friend',
  'messages',
] as const;

// Synthetic browser-preview data. Desktop always reads the local SQLite store.
function months(): Bucket[] {
  const source = [
    ['2026-06', 42, 36, 25, 31, 121],
    ['2026-07', 58, 49, 35, 42, 136],
    ['2026-08', 47, 62, 40, 30, 129],
    ['2026-09', 71, 55, 39, 53, 144],
    ['2026-10', 65, 73, 56, 49, 158],
    ['2026-11', 83, 68, 50, 65, 152],
  ];
  return source.map(([month, sent, received, me, friend, messages]) => ({
    bucket: String(month),
    sent: Number(sent),
    received: Number(received),
    reactions_by_me: Number(me),
    reactions_by_friend: Number(friend),
    messages: Number(messages),
  }));
}

function reactionTypes(total: number, emojis: string[]): ReactionType[] {
  const weights = [0.62, 0.24, 0.14];
  let left = total;
  return emojis.flatMap((emoji, index) => {
    const count =
      index === emojis.length - 1
        ? left
        : Math.min(left, Math.round(total * (weights[index] ?? 0)));
    left -= count;
    return count > 0 ? [{ emoji, count }] : [];
  });
}

function dashboard(activity: Bucket[]): DashboardData {
  const sent = activity.reduce((sum, item) => sum + item.sent, 0);
  const received = activity.reduce((sum, item) => sum + item.received, 0);
  const reacted = activity.reduce(
    (sum, item) => sum + item.reactions_by_friend,
    0,
  );
  const reactionsByMe = activity.reduce(
    (sum, item) => sum + item.reactions_by_me,
    0,
  );
  const records = activity.reduce((sum, item) => sum + item.messages, 0);
  const total = sent + received;
  const peak = activity.length
    ? activity.reduce(
        (best, item) =>
          item.sent + item.received > best.sent + best.received ? item : best,
        activity[0]!,
      )
    : undefined;
  const stamp = (bucket: string | undefined, end: boolean) => {
    if (!bucket) return null;
    const [year, month, day] = bucket.split('-').map(Number);
    if (!year || !month) return null;
    return Date.UTC(year, month - 1, end ? (day ?? 28) : 1);
  };
  const weekdayShare = [0.16, 0.18, 0.17, 0.19, 0.14, 0.08, 0.08];
  const weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hourShare = [
    0, 0, 0, 0, 0, 0, 0.01, 0.01, 0.02, 0.05, 0.04, 0.04, 0.04, 0.04, 0.03,
    0.03, 0.03, 0.04, 0.06, 0.08, 0.11, 0.12, 0.1, 0.06,
  ];
  return {
    activity,
    reactions_by_me_types: reactionTypes(reactionsByMe, ['❤', '🔥', '😂']),
    reactions_by_friend_types: reactionTypes(reacted, ['❤', '😂', '😮']),
    totals: {
      total,
      sent,
      received,
      reaction_rate: sent === 0 ? null : reacted / sent,
      reaction_rate_incoming: received === 0 ? null : reactionsByMe / received,
      reactions_by_me: reactionsByMe,
      reactions_by_friend: reacted,
      active_days: activity.length,
      covered_days: activity.length,
      avg_per_active_day: activity.length ? total / activity.length : null,
      avg_per_day: activity.length ? total / activity.length : null,
    },
    records,
    text_messages: Math.round(records * 0.08),
    text_messages_sent: Math.round(records * 0.04),
    text_messages_received: Math.round(records * 0.04),
    system_messages: Math.round(records * 0.01),
    peak_day: peak
      ? {
          date: peak.bucket.length === 7 ? `${peak.bucket}-15` : peak.bucket,
          total: peak.sent + peak.received,
          sent: peak.sent,
          received: peak.received,
        }
      : null,
    peak_month: null,
    weekdays: weekdayShare.map((share, index) => ({
      weekday: weekdayNames[index] ?? '',
      sent: Math.round(sent * share),
      received: Math.round(received * share),
      reactions: Math.round((reactionsByMe + reacted) * share),
    })),
    hours: hourShare.map((share) => Math.round(total * share)),
    months_without_owner_reactions: [],
    months_without_friend_reactions: [],
    coverage: {
      first_ms: stamp(activity[0]?.bucket, false),
      last_ms: stamp(activity.at(-1)?.bucket, true),
    },
  };
}

function daily(activity: Bucket[]): Bucket[] {
  return activity.flatMap((month) => {
    const year = Number(month.bucket.slice(0, 4));
    const number = Number(month.bucket.slice(5, 7));
    const days = new Date(year, number, 0).getDate();
    return Array.from({ length: days }, (_, index) => {
      const day = index + 1;
      const row = {
        bucket: `${month.bucket}-${String(day).padStart(2, '0')}`,
        sent: 0,
        received: 0,
        reactions_by_me: 0,
        reactions_by_friend: 0,
        messages: 0,
      };
      for (const field of FIELDS)
        row[field] =
          Math.floor(month[field] / days) + Number(day <= month[field] % days);
      return row;
    });
  });
}

function bucketKey(day: string, granularity: Granularity): string {
  if (granularity === 'month') return day.slice(0, 7);
  if (granularity === 'day') return day;
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function aggregate(days: Bucket[], granularity: Granularity): Bucket[] {
  const buckets = new Map<string, Bucket>();
  for (const day of days) {
    const key = bucketKey(day.bucket, granularity);
    const bucket = buckets.get(key) ?? {
      bucket: key,
      sent: 0,
      received: 0,
      reactions_by_me: 0,
      reactions_by_friend: 0,
      messages: 0,
    };
    for (const field of FIELDS) bucket[field] += day[field];
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
}

const alex = months();
const maria = months()
  .map((item, index) => ({
    ...item,
    sent: Math.max(0, item.sent - 19 - index * 3),
    received: item.received + 4 + index * 5,
    reactions_by_me: item.reactions_by_me - 3 + index,
    reactions_by_friend: item.reactions_by_friend - 7 - index * 2,
  }))
  .filter((item) => item.received > 0);

export const demoConversations: ConversationSummary[] = [
  {
    id: 'demo-alex',
    name: 'Алексей',
    username: 'alexey.demo',
    owner_id: 'demo-me',
    is_group: false,
    records: 840,
    participants: {},
  },
  {
    id: 'demo-maria',
    name: 'Мария',
    username: 'maria.demo',
    owner_id: 'demo-me',
    is_group: false,
    records: 840,
    participants: {},
  },
];

const demoDays: Record<string, Bucket[]> = {
  'demo-alex': daily(alex),
  'demo-maria': daily(maria),
};

export function demoDashboard(
  id: string,
  period: Period,
  timezone = 'UTC',
  granularity: Granularity = 'month',
): DashboardData | undefined {
  const days = demoDays[id];
  if (!days) return undefined;
  const today = dayInZone(new Date(), timezone);
  let from = '1970-01-01';
  let through = today;
  if (period === 'last3') {
    const end = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
    end.setUTCMonth(end.getUTCMonth() - 2);
    from = end.toISOString().slice(0, 10);
  } else if (period === 'month') {
    from = `${today.slice(0, 7)}-01`;
  } else if (period === 'year') {
    from = `${today.slice(0, 4)}-01-01`;
  } else if (typeof period === 'object') {
    from = period.custom.from;
    through = period.custom.through;
  }
  return dashboard(
    aggregate(
      days.filter((day) => day.bucket >= from && day.bucket <= through),
      granularity,
    ),
  );
}

function demoMessages(): Message[] {
  return alex.flatMap((month) =>
    Array.from({ length: 3 }, (_, index) => ({
      id: `${month.bucket}-${index}`,
      sender_id: index === 1 ? 'demo-friend' : 'demo-me',
      sender_name: index === 1 ? 'Алексей' : null,
      timestamp_ms: Date.UTC(
        Number(month.bucket.slice(0, 4)),
        Number(month.bucket.slice(5)) - 1,
        5 + index * 6,
        18,
        30,
      ),
      text: index === 1 ? 'Посмотри, что нашла' : 'Отправил в личку',
      kind: 'text' as const,
      shared_url: null,
      reactions:
        index === 1
          ? [{ sender_id: 'demo-me', emoji: '❤', timestamp_ms: null }]
          : [],
    })),
  );
}

const alexMessages = demoMessages();

export function demoMessagePage(
  id: string,
  page: number,
  pageSize: number,
): MessagePage {
  const rows = id === 'demo-alex' ? alexMessages : alexMessages.slice(0, 9);
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  return {
    rows: rows.slice((current - 1) * pageSize, current * pageSize),
    total,
    page: current,
    page_size: pageSize,
  };
}
