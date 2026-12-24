# Сборка установщиков и релиз

## Что собирается

- **Windows x64:** NSIS-установщик `Instanal_<version>_x64-setup.exe`.
- **macOS 11+, Apple Silicon:** `Instanal_<version>_aarch64.dmg`.
- Intel Mac пока не входит в релиз.
- Сборки не подписаны сертификатом: Windows SmartScreen предупредит при первом
  запуске. macOS-сборка подписана ad-hoc (`signingIdentity: "-"`), поэтому
  Gatekeeper покажет «developer cannot be verified» и предложит
  **Privacy & Security → Open Anyway**. Если macOS пишет «damaged», снимите
  карантин с установленного приложения:
  `xattr -dr com.apple.quarantine /Applications/Instanal.app`.

Workflow: `.github/workflows/release.yml`. Он запускается по тегу `v*`,
прогоняет Rust/UI-тесты и создаёт **черновик** GitHub Release с установщиками,
контрольными суммами, файлами подписи обновлений (`.sig`) и `latest.json`.
Публикация — вручную после проверки черновика. Установленное приложение
проверяет `latest.json` из опубликованного релиза и обновляет себя.

## Выпуск версии

1. Обновить версию в `desktop/src-tauri/tauri.conf.json` (`version`) и
   `desktop/ui/package.json`, если нужно.
2. Проверить локально:

   ```powershell
   cargo test --manifest-path desktop/Cargo.toml
   npm --prefix desktop/ui test
   npm --prefix desktop/ui run build
   ```

3. Закоммитить изменения и поставить тег:

   ```powershell
   git add -A
   git commit -m "chore(release): v0.1.0"
   git tag v0.1.0
   git push origin HEAD
   git push origin v0.1.0
   ```

4. Дождаться двух job'ов GitHub Actions. В Release появится черновик с
   артефактами и `SHA256SUMS-*`.
5. Скачать установщик, проверить запуск и опубликовать черновик.

Тег обязан совпадать с `version` в `tauri.conf.json`: workflow падает до
сборки, если версии расходятся.

## Локальная сборка установщика

Из каталога `desktop`:

```powershell
npm run tauri -- build --bundles nsis
```

Установщик появится в `src-tauri/target/release/bundle/nsis/`.
Для macOS используется `--bundles dmg` (сборка возможна только на macOS).

Первый запуск Tauri может скачать NSIS/WiX-инструменты. Для разработки
установщик не нужен: используйте `npm --prefix ui run dev` и
`cargo run --manifest-path src-tauri/Cargo.toml`.

`beforeBuildCommand` также запускает `scripts/stage-tools.mjs`: для Windows он
скачивает в `src-tauri/target/tool-cache` BtbN FFmpeg shared build, `yt-dlp`
закреплённой версии и `whisper.cpp` Windows x64, складывает нужные exe/DLL и
лицензии в `src-tauri/resources/tools` и включает их в установщик. Для macOS
этот шаг пока пропускается: там инструменты ищутся в `PATH` / `WHISPER_BIN`.

## Подпись (позже)

Для Windows — Authenticode-сертификат (`WINDOWS_CERTIFICATE` и пароль).
Для macOS — Developer ID Application, notarization и `APPLE_*` secrets.
Добавлять их в workflow следует только когда сертификаты уже есть; неподписанные
сборки сейчас работают, но требуют подтверждения пользователя.

## Автообновление

Обновления идут через GitHub Releases. Адрес канала и публичный ключ лежат в
`desktop/src-tauri/tauri.conf.json` (`plugins.updater`), а не в настройках
пользователя: файл настроек не должен уметь перенаправить обновления на другой
хост. Настройки приложения хранят только флаг «Проверять при запуске».

Ключевая пара подписи создаётся один раз:

```powershell
npx --prefix desktop/ui tauri signer generate --write-keys "$env:USERPROFILE\.tauri\instanal.key"
```

- Приватный ключ `%USERPROFILE%\.tauri\instanal.key` **не коммитится** и не
  попадает в логи. Его содержимое добавляется в GitHub Actions secret
  `TAURI_SIGNING_PRIVATE_KEY`, а пароль (если задан) — в
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
- Публичный ключ из `instanal.key.pub` вписывается в `pubkey` в
  `tauri.conf.json`.

Релиз без приватного ключа падает на шаге «Check that the updater is
configured»: неподписанный `latest.json` установленное приложение отклонит.
`desktop/src-tauri/tauri.release.conf.json` включает `createUpdaterArtifacts`
только в CI, поэтому локальная сборка без ключа продолжает работать.

Проверка из приложения: **Настройки → Обновления**. Кнопка «Проверить
обновления» делает один запрос к каналу; «Установить обновление» скачивает
артефакт, проверяет подпись и запускает установщик. На Windows приложение
закрывается для установки, на macOS нужно перезапустить его вручную.

## Что не входит

App Store/Microsoft Store, Intel Mac, Linux-установщики. Intel Mac и Linux
требуют отдельных записей `latest.json` и проверенных сборок.
