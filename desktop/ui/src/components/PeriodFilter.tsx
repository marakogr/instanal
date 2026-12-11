import { useState } from 'react';
import type { Granularity, Period } from '../data/native';
import { dayInZone } from '../app/timezones';
import { useI18n } from '../i18n';

const GRANULARITIES: {
  value: Granularity;
  key: 'granularity.day' | 'granularity.week' | 'granularity.month';
}[] = [
  { value: 'day', key: 'granularity.day' },
  { value: 'week', key: 'granularity.week' },
  { value: 'month', key: 'granularity.month' },
];

export function GranularitySelect({
  value,
  onChange,
}: {
  value: Granularity;
  onChange: (granularity: Granularity) => void;
}) {
  const { t } = useI18n();
  return (
    <select
      className="granularity-select"
      aria-label={t('granularity.label')}
      value={value}
      onChange={(event) => {
        const next = event.target.value;
        if (next === 'day' || next === 'week' || next === 'month')
          onChange(next);
      }}
    >
      {GRANULARITIES.map((item) => (
        <option key={item.value} value={item.value}>
          {t(item.key)}
        </option>
      ))}
    </select>
  );
}

function validDate(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const date = new Date(`${raw}T12:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw
  );
}

export function PeriodFilter({
  value,
  onChange,
  timezone,
}: {
  value: Period;
  onChange: (period: Period) => void;
  timezone: string;
}) {
  const { t } = useI18n();
  const customValue = typeof value === 'object' ? value.custom : null;
  const [editing, setEditing] = useState(false);
  const today = dayInZone(new Date(), timezone);
  const [from, setFrom] = useState(
    customValue?.from ?? `${today.slice(0, 4)}-01-01`,
  );
  const [through, setThrough] = useState(customValue?.through ?? today);
  const custom = editing || customValue !== null;
  const valid =
    validDate(from) &&
    validDate(through) &&
    from <= through &&
    from >= '1970-01-01' &&
    through <= today;
  return (
    <div className="period-filter">
      <select
        aria-label={t('period.label')}
        value={custom ? 'custom' : typeof value === 'string' ? value : 'all'}
        onChange={(event) => {
          const next = event.target.value;
          if (next === 'custom') setEditing(true);
          else {
            setEditing(false);
            onChange(next === 'month' || next === 'year' ? next : 'all');
          }
        }}
      >
        <option value="month">{t('period.month')}</option>
        <option value="year">{t('period.year')}</option>
        <option value="all">{t('period.all')}</option>
        <option value="custom">{t('period.custom')}</option>
      </select>
      {custom && (
        <div className="period-filter__custom">
          <label>
            {t('period.from')}
            <input
              aria-label={t('period.from')}
              type="date"
              value={from}
              max={through}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label>
            {t('period.to')}
            <input
              aria-label={t('period.to')}
              type="date"
              value={through}
              min={from}
              max={today}
              onChange={(event) => setThrough(event.target.value)}
            />
          </label>
          <button
            className="ui-button"
            disabled={!valid}
            onClick={() => {
              if (valid) onChange({ custom: { from, through } });
            }}
          >
            {t('period.apply')}
          </button>
        </div>
      )}
    </div>
  );
}
