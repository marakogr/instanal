import { People20Regular } from '@fluentui/react-icons';

export function ChatAvatar({
  name,
  group = false,
  loading = false,
  progress = null,
  paused = false,
}: {
  name: string;
  group?: boolean;
  loading?: boolean;
  progress?: number | null;
  paused?: boolean;
}) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toLocaleUpperCase();
  const avatar = (
    <span
      className={`history-avatar${group ? ' history-avatar--group' : ''}`}
      aria-hidden="true"
    >
      {group ? <People20Regular /> : initials || '?'}
    </span>
  );
  if (!loading) return avatar;
  const percent =
    progress === null ? null : Math.max(0, Math.min(100, progress));
  const circumference = 2 * Math.PI * 21;
  return (
    <span
      className={`avatar-progress${percent === null ? ' avatar-progress--waiting' : ''}${paused ? ' avatar-progress--paused' : ''}`}
      role="progressbar"
      aria-label={`Загрузка истории: ${name}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
      aria-valuetext={paused ? 'Загрузка приостановлена' : undefined}
    >
      {avatar}
      <svg
        className="avatar-progress__ring"
        viewBox="0 0 48 48"
        aria-hidden="true"
      >
        <circle
          cx="24"
          cy="24"
          r="21"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - (percent ?? 24) / 100)}
        />
      </svg>
    </span>
  );
}
