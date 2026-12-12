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
прогоняет Rust/UI-тесты и создаёт **черновик** GitHub Release с установщиками
и контрольными суммами. Публикация — вручную после проверки черновика.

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

## Подпись (позже)

Для Windows — Authenticode-сертификат (`WINDOWS_CERTIFICATE` и пароль).
Для macOS — Developer ID Application, notarization и `APPLE_*` secrets.
Добавлять их в workflow следует только когда сертификаты уже есть; неподписанные
сборки сейчас работают, но требуют подтверждения пользователя.

## Что не входит

Автообновление, App Store/Microsoft Store, Intel Mac, Linux-установщики.
Автообновление требует отдельного канала `latest.json` и ключей подписи.
