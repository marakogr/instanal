export const systemTimeZone =
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function dayInZone(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function readTimeZone(): string {
  try {
    const saved = localStorage.getItem('instanal.timezone');
    if (saved && timeZones.includes(saved)) return saved;
  } catch {
    // The system timezone still works when storage is unavailable.
  }
  return systemTimeZone;
}

function availableTimeZones(): string[] {
  const supported = (
    Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
  ).supportedValuesOf;
  const zones = supported ? supported('timeZone') : [systemTimeZone, 'UTC'];
  return [...new Set([systemTimeZone, 'UTC', ...zones])];
}

export const timeZones = availableTimeZones();
