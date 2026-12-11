import { Modal } from '../../components/Modal';
import { systemTimeZone, timeZones } from '../../app/timezones';

export function SettingsDialog({
  open,
  onClose,
  timezone,
  onTimezoneChange,
}: {
  open: boolean;
  onClose: () => void;
  timezone: string;
  onTimezoneChange: (zone: string) => void;
}) {
  return (
    <Modal
      open={open}
      title="Настройки"
      className="history-wizard"
      onClose={onClose}
      actions={
        <button className="ui-button ui-button--primary" onClick={onClose}>
          Готово
        </button>
      }
    >
      <label className="settings-field">
        Часовой пояс
        <select
          aria-label="Часовой пояс"
          value={timezone}
          onChange={(event) => onTimezoneChange(event.target.value)}
        >
          {timeZones.map((zone) => (
            <option key={zone}>{zone}</option>
          ))}
        </select>
      </label>
      <p className="history-note">
        Используется для дат и периодов аналитики во всех чатах и сравнении. По
        умолчанию — системный: {systemTimeZone}.
      </p>
      <button
        className="history-link"
        onClick={() => onTimezoneChange(systemTimeZone)}
      >
        Использовать системный
      </button>
    </Modal>
  );
}
