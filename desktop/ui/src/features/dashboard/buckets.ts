import type { Granularity } from '../../data/native';

/** Bucket keys are local calendar labels, so format them without a timezone shift. */
export function bucketLabel(bucket: string, granularity: Granularity): string {
  if (granularity === 'month') {
    const year = Number(bucket.slice(0, 4));
    const month = Number(bucket.slice(5, 7));
    return new Intl.DateTimeFormat('ru-RU', { month: 'short' })
      .format(new Date(Date.UTC(year, month - 1, 1)))
      .replace('.', '');
  }
  const date = new Date(`${bucket}T12:00:00Z`);
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' })
    .format(date)
    .replace('.', '');
}

export function bucketTitle(bucket: string, granularity: Granularity): string {
  if (granularity === 'month') return bucketLabel(bucket, 'month');
  const date = new Date(`${bucket}T12:00:00Z`);
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}
