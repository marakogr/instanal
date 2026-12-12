# InstAnal desktop

Rust-ядро + Tauri 2 + React/Fluent UI v9. Локальный импорт HAR в SQLite,
аналитика разговора и просмотр сообщений.

План: [ROADMAP.md](../docs/desktop/ROADMAP.md).
Карточка друга и дашборды: [DASHBOARDS.md](../docs/desktop/DASHBOARDS.md).
Frontend и тема: [FRONTEND.md](../docs/desktop/FRONTEND.md).
Формат Instagram и будущая автозагрузка:
[INSTAGRAM_CAPTURE.md](../docs/desktop/INSTAGRAM_CAPTURE.md).
Установщики и релиз: [RELEASING.md](../docs/desktop/RELEASING.md).

## Проверки

```powershell
cargo test --manifest-path desktop/Cargo.toml
cargo fmt --manifest-path desktop/Cargo.toml --all -- --check
cargo clippy --manifest-path desktop/Cargo.toml --workspace --all-targets -- -D warnings

npm --prefix desktop/ui test
npm --prefix desktop/ui run build
npm --prefix desktop/ui run test:e2e
```

Первая сборка скачивает Cargo/npm-зависимости. Для браузерных тестов один раз
нужен Chromium: `npm exec --prefix desktop/ui -- playwright install chromium --only-shell`.

## Desktop-приложение

Из каталога `desktop` в двух терминалах:

```powershell
npm --prefix ui run dev
cargo run --manifest-path src-tauri/Cargo.toml
```

В приложении: «Добавить данные» → «Из файла» → выбрать файл → отметить разговоры → «Сохранить выбранное».
Есть и автозагрузка: «Загрузить из браузера» открывает отдельный профиль
Яндекс Браузера, вы входите, дожидаетесь списка чатов и нажимаете
«Остановить запись». Затем выбираете один чат и период → «Загрузить 1 чат».
Период по умолчанию — с начала года, даты в вашем часовом поясе. После полной
загрузки сообщения сохраняются автоматически; кнопка «Посмотреть статистику»
открывает карточку. Загрузку можно свернуть или поставить на паузу и выбрать:
продолжить, сохранить собранное или удалить только текущую загрузку.
При неполной загрузке показывается причина. Ручная прокрутка тоже
сохранена. Node.js, Playwright и сборщик входят в установщик; нужен только
Яндекс Браузер или Chrome. Если браузер не найден, HAR-файл можно импортировать
вручную. Подробности — в INSTAGRAM_CAPTURE.md.
Данные пишутся в SQLite в каталоге приложения (`instanal.sqlite`). Повторный
импорт обновляет известные записи, не удаляя уже сохранённые поля.
Ненужный разговор можно удалить из локальной базы через корзину в заголовке;
исходный HAR при этом не меняется.

Установщик Windows собирается локально командой из каталога `desktop`
(`npm run tauri -- build --bundles nsis`);
macOS `.dmg` собирается на macOS. GitHub Actions создаёт черновик релиза по
тегу `v*`. Подробности и ограничения подписи: [RELEASING.md](../docs/desktop/RELEASING.md).

## Preview интерфейса без Tauri

```powershell
npm --prefix desktop/ui run dev
```

Открыть `http://127.0.0.1:1420`. В preview используются только вымышленные
разговоры; импорт файла доступен лишь в desktop-сборке.

## CLI: диагностика и импорт

```powershell
cargo run --manifest-path desktop/Cargo.toml -p instanal-cli -- inspect-har "<file.har|file.json>"
cargo run --manifest-path desktop/Cargo.toml -p instanal-cli -- list-har "<file>"
cargo run --manifest-path desktop/Cargo.toml -p instanal-cli -- import-har "<file>" --db "C:\path\instanal.sqlite" --conversation "<id>"
cargo run --manifest-path desktop/Cargo.toml -p instanal-cli -- list-conversations --db "C:\path\instanal.sqlite"
cargo run --manifest-path desktop/Cargo.toml -p instanal-cli -- dashboard --db "C:\path\instanal.sqlite" --conversation "<id>"
cargo run --manifest-path desktop/Cargo.toml -p instanal-cli -- messages --db "C:\path\instanal.sqlite" --conversation "<id>" --page 1
```

`inspect-har` не печатает тексты, имена, URL, заголовки или идентификаторы.
`import-har` сохраняет выбранный разговор; `--conversation` можно повторять.
`list-har` показывает найденные разговоры для выбора.

Коды выхода `inspect-har`: `0` — события сообщений найдены, `2` — истории нет
или формат не распознан, `1` — файл не читается / не HAR / превышен лимит.

Ограничения: файл до 256 MiB, response body до 8 MiB, HAR парсится в память.
Полнота истории не подтверждается фактом наличия страниц. Сообщения, реакции,
вложения и покрытие пока не отображаются как отдельная история импортов.

Проверено локально на HAR около 111 MiB: импорт выбранного личного разговора
дал 60 записей без дублей; метрики ограничены этим разговором. Личный файл
в репозиторий не добавлялся.

Для необязательного теста на личном файле:

```powershell
$env:INSTANAL_TEST_HAR = "C:\path\chat.json"
cargo test --manifest-path desktop/Cargo.toml --test local_har -- --ignored
Remove-Item Env:INSTANAL_TEST_HAR
```

Не кладите личные файлы в репозиторий. Если нужна локальная копия внутри
проекта, используйте игнорируемую папку `desktop/private/`.
