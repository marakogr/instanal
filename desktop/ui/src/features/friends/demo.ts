import type {
  ComparisonReelProfile,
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
// Twelve months keep the "year" filter and every granularity meaningful.
function months(): Bucket[] {
  const year = new Date().getFullYear();
  const source = [
    ['01', 38, 31, 21, 27, 108],
    ['02', 44, 35, 24, 30, 112],
    ['03', 52, 41, 28, 34, 118],
    ['04', 47, 44, 26, 32, 115],
    ['05', 61, 52, 35, 40, 126],
    ['06', 42, 36, 25, 31, 121],
    ['07', 58, 49, 35, 42, 136],
    ['08', 47, 62, 40, 30, 129],
    ['09', 71, 55, 39, 53, 144],
    ['10', 65, 73, 56, 49, 158],
    ['11', 83, 68, 50, 65, 152],
    ['12', 76, 64, 48, 57, 147],
  ];
  return source.map(([month, sent, received, me, friend, messages]) => ({
    bucket: `${year}-${month}`,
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
const maria = alex.map((item, index) => ({
  ...item,
  sent: Math.max(0, item.sent - 18 - index * 2),
  received: item.received + 6 + index * 3,
  reactions_by_me: Math.max(0, item.reactions_by_me - 3 + index),
  reactions_by_friend: Math.max(0, item.reactions_by_friend - 7 - index * 2),
}));
const group = alex.map((item, index) => ({
  ...item,
  sent: item.sent + 12 + index,
  received: item.received + 9 + index,
  reactions_by_me: item.reactions_by_me + 4,
  reactions_by_friend: item.reactions_by_friend + 6,
  messages: item.messages + 14,
}));

const totalMessages = (rows: Bucket[]) =>
  rows.reduce((sum, item) => sum + item.messages, 0);

export const demoConversations: ConversationSummary[] = [
  {
    id: 'demo-alex',
    name: 'Алексей',
    username: 'alexey.demo',
    owner_id: 'demo-me',
    is_group: false,
    records: totalMessages(alex),
    participants: {},
  },
  {
    id: 'demo-maria',
    name: 'Мария',
    username: 'maria.demo',
    owner_id: 'demo-me',
    is_group: false,
    records: totalMessages(maria),
    participants: {},
  },
  {
    id: 'demo-trip',
    name: 'Поездка в Казань',
    username: null,
    owner_id: 'demo-me',
    is_group: true,
    records: totalMessages(group),
    participants: {
      'demo-me': 'Вы',
      'demo-friend': 'Алексей',
      'demo-third': 'Мария',
    },
  },
];

const demoDays: Record<string, Bucket[]> = {
  'demo-alex': daily(alex),
  'demo-maria': daily(maria),
  'demo-trip': daily(group),
};

const demoProfiles: Record<string, readonly (readonly [string, number])[]> = {
  'demo-alex': [
    ['юмор_скетч', 18],
    ['животные', 12],
    ['еда', 8],
    ['спорт', 6],
    ['музыка', 4],
    ['игры', 3],
    ['путешествия', 5],
    ['мем', 2],
    ['авто', 2],
    ['IT_технологии', 1],
  ],
  'demo-maria': [
    ['еда', 15],
    ['путешествия', 11],
    ['животные', 9],
    ['юмор_скетч', 7],
    ['кино_сериалы', 6],
    ['красота_стиль', 4],
    ['отношения_знакомства', 3],
    ['музыка', 2],
  ],
  'demo-trip': [
    ['путешествия', 17],
    ['еда', 12],
    ['спорт', 8],
    ['юмор_скетч', 5],
    ['музыка', 3],
    ['животные', 2],
    ['кино_сериалы', 1],
  ],
};

export function demoReelProfiles(
  ids: readonly string[],
  period: Period,
): ComparisonReelProfile[] {
  const factor =
    period === 'month'
      ? 0.18
      : period === 'last3'
        ? 0.45
        : typeof period === 'object'
          ? 0.3
          : 1;
  return ids.map((id) => {
    const source = demoProfiles[id] ?? demoProfiles['demo-alex']!;
    const topics = source.map(([topic, count]) => ({
      topic,
      reels_count: Math.max(1, Math.round(count * factor)),
    }));
    const withTopic = topics.reduce((sum, item) => sum + item.reels_count, 0);
    return {
      conversation_id: id,
      topics,
      with_topic: withTopic,
      total: withTopic + Math.max(1, Math.round(12 * factor)),
    };
  });
}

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

function messagesFor(
  id: string,
  rows: Bucket[],
  senders: { id: string; name: string | null }[],
): Message[] {
  return rows.flatMap((month, monthIndex) =>
    Array.from({ length: 3 }, (_, index) => {
      const sender = senders[(monthIndex + index) % senders.length]!;
      const day = 4 + index * 7;
      return {
        id: `${id}-${month.bucket}-${index}`,
        sender_id: sender.id,
        sender_name: sender.name,
        timestamp_ms: Date.UTC(
          Number(month.bucket.slice(0, 4)),
          Number(month.bucket.slice(5)) - 1,
          day,
          18,
          10 + index * 9,
        ),
        text:
          index === 0
            ? 'Скинул ссылку в личку'
            : index === 1
              ? 'Посмотри, что нашла'
              : 'Вечером созвонимся?',
        kind: 'text' as const,
        shared_url: null,
        reactions:
          index === 1
            ? [{ sender_id: 'demo-me', emoji: '❤', timestamp_ms: null }]
            : [],
      };
    }),
  );
}

const demoMessages: Record<string, Message[]> = {
  'demo-alex': messagesFor('demo-alex', alex, [
    { id: 'demo-me', name: null },
    { id: 'demo-friend', name: 'Алексей' },
  ]),
  'demo-maria': messagesFor('demo-maria', maria, [
    { id: 'demo-me', name: null },
    { id: 'demo-third', name: 'Мария' },
  ]),
  'demo-trip': messagesFor('demo-trip', group, [
    { id: 'demo-me', name: null },
    { id: 'demo-friend', name: 'Алексей' },
    { id: 'demo-third', name: 'Мария' },
  ]),
};

export function demoMessagePage(
  id: string,
  page: number,
  pageSize: number,
): MessagePage {
  const rows = demoMessages[id] ?? demoMessages['demo-alex'] ?? [];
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
