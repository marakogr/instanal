import { chartColors } from '../../app/theme';
import type { ComparisonReelProfile } from '../../data/native';
import { humanizeTopic } from '../reels/labels';

export const REST_TOPIC = '__rest__';
export const MAX_SIMILARITY_AXES = 8;

export interface SimilarityEntry {
  id: string;
  name: string;
}

export interface TopicSimilarityAxis {
  key: string;
  label: string;
}

export interface TopicSimilaritySeries {
  id: string;
  name: string;
  color: string;
  values: number[];
}

export interface TopicSimilarityPair {
  leftId: string;
  leftName: string;
  rightId: string;
  rightName: string;
  leftColor: string;
  rightColor: string;
  similarity: number;
  percent: number;
}

export interface TopicSimilarityMissing {
  id: string;
  name: string;
}

export interface TopicSimilarityModel {
  axes: TopicSimilarityAxis[];
  axisMax: number;
  series: TopicSimilaritySeries[];
  pairs: TopicSimilarityPair[];
  missing: TopicSimilarityMissing[];
}

interface ResolvedProfile {
  id: string;
  name: string;
  color: string;
  topics: Map<string, number>;
  total: number;
  valid: boolean;
}

function roundShare(count: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((count / total) * 1000) / 10;
}

function cosine(left: Map<string, number>, right: Map<string, number>): number {
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (const [topic, count] of left) {
    leftNorm += count * count;
    dot += count * (right.get(topic) ?? 0);
  }
  for (const count of right.values()) rightNorm += count * count;
  const denominator = Math.sqrt(leftNorm) * Math.sqrt(rightNorm);
  if (denominator === 0) return 0;
  return Math.max(0, Math.min(1, dot / denominator));
}

function readTopics(profile: ComparisonReelProfile | undefined) {
  const topics = new Map<string, number>();
  let total = 0;
  for (const item of profile?.topics ?? []) {
    const topic = item.topic.trim();
    if (!topic || !(item.reels_count > 0)) continue;
    topics.set(topic, (topics.get(topic) ?? 0) + item.reels_count);
    total += item.reels_count;
  }
  return { topics, total };
}

export function buildTopicSimilarity(
  entries: readonly SimilarityEntry[],
  profiles: readonly ComparisonReelProfile[],
  restLabel: string,
  maxAxes = MAX_SIMILARITY_AXES,
): TopicSimilarityModel {
  const byId = new Map(
    profiles.map((profile) => [profile.conversation_id, profile]),
  );
  const resolved: ResolvedProfile[] = entries.map((entry, index) => {
    const profile = byId.get(entry.id);
    const { topics, total } = readTopics(profile);
    return {
      id: entry.id,
      name: entry.name,
      color: chartColors[index % chartColors.length] ?? '#3b82f6',
      topics,
      total,
      valid: total > 0,
    };
  });

  const union = new Map<string, number>();
  for (const profile of resolved) {
    if (!profile.valid) continue;
    for (const [topic, count] of profile.topics) {
      union.set(topic, (union.get(topic) ?? 0) + count);
    }
  }
  const orderedTopics = Array.from(union.entries()).sort(
    (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
  );
  const limit = Math.max(1, Math.floor(maxAxes));
  const axes: TopicSimilarityAxis[] = [];
  const rest = new Set<string>();
  if (orderedTopics.length > limit) {
    for (const [topic] of orderedTopics.slice(0, limit - 1)) {
      axes.push({ key: topic, label: humanizeTopic(topic) });
    }
    for (const [topic] of orderedTopics.slice(limit - 1)) rest.add(topic);
    axes.push({ key: REST_TOPIC, label: restLabel });
  } else {
    for (const [topic] of orderedTopics) {
      axes.push({ key: topic, label: humanizeTopic(topic) });
    }
  }

  const series: TopicSimilaritySeries[] = resolved
    .filter((profile) => profile.valid)
    .map((profile) => ({
      id: profile.id,
      name: profile.name,
      color: profile.color,
      values: axes.map((axis) => {
        if (axis.key === REST_TOPIC) {
          let count = 0;
          for (const topic of rest) count += profile.topics.get(topic) ?? 0;
          return roundShare(count, profile.total);
        }
        return roundShare(profile.topics.get(axis.key) ?? 0, profile.total);
      }),
    }));

  const peak = series.reduce((max, item) => Math.max(max, ...item.values), 0);
  const axisMax = Math.max(10, Math.min(100, Math.ceil(peak / 10) * 10));

  const pairs: TopicSimilarityPair[] = [];
  for (let leftIndex = 0; leftIndex < resolved.length; leftIndex += 1) {
    const left = resolved[leftIndex]!;
    if (!left.valid) continue;
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < resolved.length;
      rightIndex += 1
    ) {
      const right = resolved[rightIndex]!;
      if (!right.valid) continue;
      const raw = cosine(left.topics, right.topics);
      pairs.push({
        leftId: left.id,
        leftName: left.name,
        rightId: right.id,
        rightName: right.name,
        leftColor: left.color,
        rightColor: right.color,
        similarity: raw,
        percent: Math.round(raw * 100),
      });
    }
  }
  pairs.sort(
    (left, right) =>
      right.percent - left.percent ||
      left.leftName.localeCompare(right.leftName) ||
      left.rightName.localeCompare(right.rightName),
  );

  const missing = resolved
    .filter((profile) => !profile.valid)
    .map(({ id, name }) => ({ id, name }));

  return { axes, axisMax, series, pairs, missing };
}
