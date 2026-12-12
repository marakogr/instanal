import { useEffect, useState } from 'react';
import { Modal } from '../../components/Modal';
import { timeZones } from '../../app/timezones';
import { confirmAction } from '../../data/confirm';
import {
  isDesktop,
  native,
  type AiProvider,
  type AiSettingsView,
  type UpdateStatus,
} from '../../data/native';
import { LOCALES, useI18n } from '../../i18n';

const PROVIDERS: {
  id: AiProvider;
  label: string;
  model: string;
  hint: string;
}[] = [
  {
    id: 'open_ai',
    label: 'OpenAI',
    model: 'gpt-4o-mini',
    hint: 'Нужен API-ключ платформы OpenAI. Подписка ChatGPT Plus доступ к API не даёт — запросы оплачиваются отдельно.',
  },
  {
    id: 'deep_seek',
    label: 'DeepSeek',
    model: 'deepseek-chat',
    hint: 'Ключ из платформы DeepSeek, оплата по токенам.',
  },
  {
    id: 'open_code_go',
    label: 'OpenCode Go',
    model: 'deepseek-v4.1-flash',
    hint: 'Подписка OpenCode Go включает API: создайте ключ в консоли opencode.ai — отдельная оплата за токены не нужна.',
  },
  {
    id: 'giga_chat',
    label: 'GigaChat',
    model: 'GigaChat',
    hint: 'Ключ авторизации из проекта GigaChat; токен доступа запрашивается автоматически.',
  },
  {
    id: 'yandex',
    label: 'Yandex AI Studio',
    model: 'yandexgpt-lite',
    hint: 'API-ключ сервисного аккаунта и folder id. Роль ai.languageModels.user.',
  },
  {
    id: 'custom',
    label: 'Свой OpenAI-совместимый',
    model: '',
    hint: 'Любой OpenAI-совместимый endpoint и Bearer-ключ. Сюда же подходит локальный прокси, который уже авторизован по подписке (OpenCode, Codex и т. п.): http://127.0.0.1:<port>/v1 — http разрешён только для localhost.',
  },
];

function backupErrorText(code: unknown): string {
  switch (String(code)) {
    case 'backup_write_failed':
      return 'Не удалось записать резервную копию. Проверьте папку и права.';
    case 'backup_read_failed':
      return 'Не удалось прочитать файл резервной копии.';
    case 'backup_invalid':
      return 'Файл не похож на резервную копию Instanal.';
    case 'backup_incompatible':
      return 'Копия создана более новой версией приложения и несовместима с текущей.';
    case 'backup_snapshot_failed':
    case 'backup_database_failed':
    case 'backup_restore_failed':
      return 'Не удалось создать или применить снимок базы. Текущие данные не изменены.';
    case 'cannot_save_file':
    case 'cannot_open_file':
      return 'Не удалось выбрать файл.';
    default:
      return 'Операция с резервной копией не выполнена.';
  }
}

function aiErrorText(code: unknown): string {
  switch (String(code)) {
    case 'invalid_model':
      return 'Модель должна быть одним словом без пробелов.';
    case 'invalid_base_url':
      return 'Адрес API должен начинаться с https:// (http разрешён только для localhost).';
    case 'invalid_folder':
      return 'Для Yandex AI Studio нужен идентификатор каталога (folder id).';
    case 'invalid_key':
      return 'Ключ пустой или содержит недопустимые символы.';
    case 'secure_storage_unavailable':
      return 'Системное хранилище секретов недоступно. Ключ не сохранён.';
    default:
      return 'Не удалось сохранить настройки ИИ.';
  }
}

type UpdateErrorKey =
  | 'settings.updates.error.notConfigured'
  | 'settings.updates.error.check'
  | 'settings.updates.error.install'
  | 'settings.updates.error.prefs'
  | 'settings.updates.error.generic';

function updateErrorKey(code: unknown): UpdateErrorKey {
  const value = String(code);
  if (value.startsWith('update_not_configured')) {
    return 'settings.updates.error.notConfigured';
  }
  switch (value) {
    case 'update_check_failed':
      return 'settings.updates.error.check';
    case 'update_install_failed':
      return 'settings.updates.error.install';
    case 'update_prefs_failed':
      return 'settings.updates.error.prefs';
    default:
      return 'settings.updates.error.generic';
  }
}

export function SettingsDialog({
  open,
  onClose,
  timezone,
  onTimezoneChange,
  onAiChanged,
  onDataChanged,
}: {
  open: boolean;
  onClose: () => void;
  timezone: string;
  onTimezoneChange: (zone: string) => void;
  onAiChanged?: (settings: AiSettingsView | null) => void;
  onDataChanged?: () => Promise<void> | void;
}) {
  const [ai, setAi] = useState<AiSettingsView | null>(null);
  const [provider, setProvider] = useState<AiProvider>('open_ai');
  const [model, setModel] = useState('gpt-4o-mini');
  const [baseUrl, setBaseUrl] = useState('');
  const [folderId, setFolderId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dataBusy, setDataBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateAction, setUpdateAction] = useState<
    'checking' | 'installing' | null
  >(null);
  const [updateError, setUpdateError] = useState<UpdateErrorKey | null>(null);
  const [updateNotice, setUpdateNotice] = useState<
    'upToDate' | 'installed' | null
  >(null);
  const { locale, setLocale, t } = useI18n();

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setApiKey('');
    if (!isDesktop()) return;
    let cancelled = false;
    native
      .aiSettings()
      .then((settings) => {
        if (cancelled) return;
        setAi(settings);
        setProvider(settings.provider);
        setModel(settings.model);
        setBaseUrl(settings.base_url);
        setFolderId(settings.folder_id ?? '');
        setEnabled(settings.enabled);
        onAiChanged?.(settings);
      })
      .catch(() => {
        if (!cancelled) setError('Не удалось прочитать настройки ИИ.');
      });
    return () => {
      cancelled = true;
    };
  }, [open, onAiChanged]);

  // `update_status` is local: it reports the version and whether the build has
  // a release feed, and never contacts the update server. The automatic result
  // from startup is included, so an available release is visible immediately.
  useEffect(() => {
    if (!open) return;
    setUpdateError(null);
    setUpdateNotice(null);
    if (!isDesktop()) return;
    let cancelled = false;
    native
      .updateStatus()
      .then((status) => {
        if (!cancelled) setUpdate(status);
      })
      .catch(() => {
        if (!cancelled) setUpdate(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  function chooseProvider(next: AiProvider) {
    setProvider(next);
    const preset = PROVIDERS.find((item) => item.id === next);
    if (preset) setModel(preset.model);
    setBaseUrl('');
    setError(null);
    setNotice(null);
  }

  async function save() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await native.saveAiSettings({
        provider,
        model: model.trim() || undefined,
        base_url: baseUrl.trim() || undefined,
        folder_id: folderId.trim() || undefined,
        enabled,
        api_key: apiKey.trim() || undefined,
      });
      setAi(saved);
      setApiKey('');
      setEnabled(saved.enabled);
      setNotice(
        saved.enabled
          ? 'Подключение сохранено, анализ включён.'
          : 'Подключение сохранено, анализ выключен.',
      );
      onAiChanged?.(saved);
    } catch (reason) {
      setError(aiErrorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function createBackup() {
    setDataBusy(true);
    setError(null);
    setDataNotice(null);
    try {
      const path = await native.createBackup();
      setDataNotice(
        path
          ? `Резервная копия сохранена: ${path}`
          : 'Сохранение резервной копии отменено.',
      );
    } catch (reason) {
      setError(backupErrorText(reason));
    } finally {
      setDataBusy(false);
    }
  }

  async function restoreBackup() {
    if (
      !confirmAction(
        'Восстановить данные из резервной копии? Текущие чаты останутся, данные сольются по ID сообщений.',
      )
    ) {
      return;
    }
    setDataBusy(true);
    setError(null);
    setDataNotice(null);
    try {
      const result = await native.restoreBackup();
      if (result) {
        setDataNotice(
          `Восстановлено: добавлено ${result.added}, обновлено ${result.updated}, без изменений ${result.unchanged}.`,
        );
        await onDataChanged?.();
      } else {
        setDataNotice('Восстановление отменено.');
      }
    } catch (reason) {
      setError(backupErrorText(reason));
    } finally {
      setDataBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await native.clearAiSettings();
      setAi(null);
      setProvider('open_ai');
      setModel('gpt-4o-mini');
      setBaseUrl('');
      setFolderId('');
      setApiKey('');
      setEnabled(false);
      setNotice('Подключение удалено, ключ стёрт из системного хранилища.');
      onAiChanged?.(null);
    } catch (reason) {
      setError(aiErrorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function changeAutoCheck(enabled: boolean) {
    setUpdateError(null);
    setUpdateNotice(null);
    try {
      setUpdate(await native.setUpdateAutoCheck(enabled));
    } catch (reason) {
      setUpdateError(updateErrorKey(reason));
    }
  }

  async function checkUpdates() {
    setUpdateBusy(true);
    setUpdateAction('checking');
    setUpdateError(null);
    setUpdateNotice(null);
    try {
      const status = await native.checkUpdates();
      setUpdate(status);
      if (!status.available_version) setUpdateNotice('upToDate');
    } catch (reason) {
      setUpdateError(updateErrorKey(reason));
    } finally {
      setUpdateBusy(false);
      setUpdateAction(null);
    }
  }

  async function installUpdate() {
    setUpdateBusy(true);
    setUpdateAction('installing');
    setUpdateError(null);
    setUpdateNotice(null);
    try {
      const status = await native.installUpdate();
      if (status.available_version) {
        // The version in `status` is now on disk; do not offer it again.
        setUpdate({
          ...status,
          available_version: null,
          notes: null,
          last_error: null,
        });
        setUpdateNotice('installed');
      } else {
        setUpdate(status);
        setUpdateNotice('upToDate');
      }
    } catch (reason) {
      setUpdateError(updateErrorKey(reason));
    } finally {
      setUpdateBusy(false);
      setUpdateAction(null);
    }
  }

  return (
    <Modal
      open={open}
      title="Настройки"
      className="history-wizard settings-dialog"
      canClose={!busy && !dataBusy && !updateBusy}
      onClose={onClose}
      actions={
        <button
          className="ui-button ui-button--primary"
          disabled={busy || dataBusy}
          onClick={onClose}
        >
          {t('common.done')}
        </button>
      }
    >
      <label className="settings-field">
        {t('settings.language')}
        <select
          aria-label={t('settings.language')}
          value={locale}
          onChange={(event) => setLocale(event.target.value as typeof locale)}
        >
          {LOCALES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-field">
        {t('settings.timezone')}
        <select
          aria-label={t('settings.timezone')}
          value={timezone}
          onChange={(event) => onTimezoneChange(event.target.value)}
        >
          {timeZones.map((zone) => (
            <option key={zone}>{zone}</option>
          ))}
        </select>
      </label>
      <section className="ai-settings" aria-label="ИИ-аналитик">
        <h3>{t('settings.ai.title')}</h3>
        <label className="widget-option settings-toggle">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          {t('settings.ai.enable')}
        </label>
        {!isDesktop() ? (
          <p className="history-note">
            Настройка доступна в установленном приложении.
          </p>
        ) : (
          <>
            {enabled && (
              <>
                <p className="history-note">{t('settings.ai.note')}</p>
                <label className="settings-field">
                  {t('settings.ai.provider')}
                  <select
                    aria-label={t('settings.ai.provider')}
                    value={provider}
                    onChange={(event) =>
                      chooseProvider(event.target.value as AiProvider)
                    }
                  >
                    {PROVIDERS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="history-note">
                  {PROVIDERS.find((item) => item.id === provider)?.hint}
                </p>
                <label className="settings-field">
                  {t('settings.ai.model')}
                  <input
                    aria-label={t('settings.ai.model')}
                    value={model}
                    placeholder="gpt-4o-mini"
                    onChange={(event) => setModel(event.target.value)}
                  />
                </label>
                {provider === 'yandex' && (
                  <label className="settings-field">
                    {t('settings.ai.folder')}
                    <input
                      aria-label={t('settings.ai.folder')}
                      value={folderId}
                      placeholder="b1g..."
                      onChange={(event) => setFolderId(event.target.value)}
                    />
                  </label>
                )}
                <label className="settings-field">
                  {t('settings.ai.base')}{' '}
                  {provider === 'custom' ? '' : '(optional)'}
                  <input
                    aria-label={t('settings.ai.base')}
                    value={baseUrl}
                    placeholder="https://…"
                    onChange={(event) => setBaseUrl(event.target.value)}
                  />
                </label>
                <label className="settings-field">
                  {t('settings.ai.key')}
                  <input
                    aria-label={t('settings.ai.key')}
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    placeholder={ai?.configured ? '••••••••' : 'sk-…'}
                    onChange={(event) => setApiKey(event.target.value)}
                  />
                </label>
              </>
            )}
            <div className="settings-actions">
              <button
                className="ui-button ui-button--primary"
                disabled={busy}
                onClick={() => void save()}
              >
                {busy ? '…' : t('settings.ai.save')}
              </button>
              {ai?.configured && (
                <button
                  className="ui-button"
                  disabled={busy}
                  onClick={() => void remove()}
                >
                  {t('settings.ai.remove')}
                </button>
              )}
            </div>
            {notice && (
              <p className="history-note" role="status">
                {notice}
              </p>
            )}
          </>
        )}
      </section>

      <section className="ai-settings" aria-label="Резервные копии">
        <h3>Данные и резервные копии</h3>
        <p className="history-note">
          Полная копия библиотеки: чаты, сообщения, реакции и сохранённые
          анализы. Ключи API и cookies не входят. Файл содержит личную переписку
          — храните его в надёжном месте.
        </p>
        {!isDesktop() ? (
          <p className="history-note">
            Резервные копии доступны в установленном приложении.
          </p>
        ) : (
          <>
            <div className="settings-actions">
              <button
                className="ui-button ui-button--primary"
                disabled={dataBusy}
                onClick={() => void createBackup()}
              >
                {dataBusy ? '…' : 'Создать резервную копию'}
              </button>
              <button
                className="ui-button"
                disabled={dataBusy}
                onClick={() => void restoreBackup()}
              >
                Восстановить из копии
              </button>
            </div>
            {dataNotice && (
              <p className="history-note" role="status">
                {dataNotice}
              </p>
            )}
          </>
        )}
      </section>

      <section className="ai-settings" aria-label={t('settings.updates.title')}>
        <h3>{t('settings.updates.title')}</h3>
        {update && (
          <p className="history-note">
            {t('settings.updates.currentVersion', {
              version: update.current_version,
            })}
          </p>
        )}
        {!isDesktop() ? (
          <p className="history-note">{t('settings.updates.desktopOnly')}</p>
        ) : !update ? (
          <p className="history-note">{t('settings.updates.error.generic')}</p>
        ) : !update.configured ? (
          <p className="history-note">{t('settings.updates.notConfigured')}</p>
        ) : (
          <>
            <label className="widget-option settings-toggle">
              <input
                type="checkbox"
                checked={update.auto_check}
                disabled={updateBusy}
                onChange={(event) => void changeAutoCheck(event.target.checked)}
              />
              {t('settings.updates.autoCheck')}
            </label>
            <p className="history-note">
              {t('settings.updates.autoCheckHint')}
            </p>
            <div className="settings-actions">
              <button
                className="ui-button ui-button--primary"
                disabled={busy || updateBusy}
                onClick={() => void checkUpdates()}
              >
                {updateAction === 'checking'
                  ? t('settings.updates.checking')
                  : t('settings.updates.check')}
              </button>
              {update.available_version && (
                <button
                  className="ui-button"
                  disabled={busy || updateBusy}
                  onClick={() => void installUpdate()}
                >
                  {updateAction === 'installing'
                    ? t('settings.updates.installing')
                    : t('settings.updates.install')}
                </button>
              )}
            </div>
            {update.available_version && (
              <p className="history-note" role="status">
                {t('settings.updates.available', {
                  version: update.available_version,
                })}
              </p>
            )}
            {updateNotice === 'upToDate' && (
              <p className="history-note" role="status">
                {t('settings.updates.upToDate')}
              </p>
            )}
            {updateNotice === 'installed' && (
              <p className="history-note" role="status">
                {t('settings.updates.installed')}
              </p>
            )}
            {updateError && (
              <p className="form-error" role="alert">
                {t(updateError)}
              </p>
            )}
            {!updateError && update.last_error && (
              <p className="history-note">
                {t('settings.updates.lastCheckFailed')}
              </p>
            )}
          </>
        )}
      </section>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
