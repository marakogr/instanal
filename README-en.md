# Instanal

<p align="center">
  <strong>Local Instagram chat analytics.</strong><br>
  Reels, reactions, messages and conversation comparisons on your own computer —
  no server, accounts or cloud.
</p>

<p align="center">
  <a href="README.md">Русский</a> ·
  <a href="#features">Features</a> ·
  <a href="#install">Install</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#demo">Demo</a> ·
  <a href="#development">Development</a>
</p>

<p align="center">
  <a href="https://github.com/marakogr/instanal/releases/latest"><img src="https://img.shields.io/badge/Download-Windows%20installer-2ea44f?style=for-the-badge&amp;logo=windows" alt="Download the Windows installer"></a>
</p>

<p align="center">
  <img src="docs/assets/demo.gif" alt="Instanal demo: chat card, charts and a real AI analysis on synthetic data" width="860">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://github.com/marakogr/instanal/releases"><img src="https://img.shields.io/github/v/release/marakogr/instanal?include_prereleases&amp;label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20(Apple%20Silicon)-lightgrey.svg" alt="Platforms: Windows and Apple Silicon macOS">
  <img src="https://img.shields.io/badge/built%20with-Tauri%202-24C8DB.svg" alt="Built with Tauri 2">
  <img src="https://img.shields.io/badge/status-early%20preview-yellow.svg" alt="Status: early preview">
</p>

> **Early preview.** The app works and has tests, but the interface and the
> local database format can still change between releases. Keep a backup before
> updating.

Instanal imports an Instagram chat export (HAR/JSON) into a local SQLite
database and shows a conversation card: how many Reels were sent and received,
who reacts, how activity changes by day, week and month, and what happened on a
specific day. Two to four chats can be compared over the same period. Everything
is computed on the machine; the app goes online only for optional AI analysis.

## Why Instanal

- **Local-first.** No backend, subscription or telemetry. The database is one
  SQLite file and the export is your own HAR. No Docker, PostgreSQL or Superset.
- **Honest metrics.** Sent and received Reels, reaction rates, sending balance,
  reaction types, active days and the peak day.
- **One period for every chart.** Month, year, all time or a custom range;
  day/week/month granularity; an explicit IANA time zone including DST.
- **The friend card is the main screen.** Open a chat and see every enabled
  widget. Customising one chat does not change the others.
- **Comparison.** Up to four conversations side by side, one shared period and a
  separate summary table.
- **Export.** A self-contained HTML report with every visible chart, no scripts
  and no remote assets. A saved analysis can be exported to DOCX or PDF.
- **Optional AI.** Provider and key live in Settings, the key in the system
  keyring. Only aggregates leave the app — no texts, names or identifiers.
- **Reel analysis is a separate consent.** Once enabled, the app downloads a
  video, transcribes speech and samples frames locally, gets a topic and format,
  then deletes the media. Only the public reel's caption, hashtags and transcript
  reach the configured AI provider; sender, reactions and chat ids do not. The
  Reel tab adds topic dynamics, response charts, text/semantic search and a local
  ONNX embedding model downloaded on demand.

### Is it for you?

Instanal fits if you want to understand your own conversations without handing
them to a third-party service. It is not a messenger and not a surveillance
tool: it reads only the export you choose and cannot open someone else's account.

## Features

| Area | What you get |
| --- | --- |
| **Import** | Guided capture through a separate browser profile, re-import without duplicates. |
| **Chats** | Conversation list with avatar, name and username; personal and group chats; search. |
| **Overview** | Every enabled chart and stat: Reels, reactions, balance, peaks, active days, averages. |
| **Messages** | Bubbles, dates, attachments, links and reactions; system events are not shown as Reels. |
| **Reels** | Period and cost estimate, local transcription/frames, AI topic classification, topic dynamics, response chart, text and local semantic search. |
| **Periods** | Shared Month / Year / All time / Custom range filter and day/week/month granularity. |
| **Comparison** | 2–4 conversations, shared period and time zone, separate comparison widgets. |
| **Customisation** | Add, hide and version widgets per chat. |
| **Export** | HTML report for a card; DOCX/PDF for a saved analysis. |
| **AI** | Brief and detailed analysis, run history in SQLite, aggregates only. |
| **Languages** | Russian, English, Ukrainian, German, French, Spanish, Turkish, Chinese, Japanese. |

## Install

**Windows 10/11 x64.** Download `Instanal_<version>_x64-setup.exe` from
[Releases](https://github.com/marakogr/instanal/releases) and verify it against
`SHA256SUMS-windows-x64.txt`. Builds are not code-signed yet, so SmartScreen may
show “Windows protected your PC”: **More info → Run anyway**.

The Windows installer now bundles `yt-dlp`, `ffmpeg`/`ffprobe` and `whisper-cli`
with its DLLs, so Reels analysis works without manually installing external
tools. The Whisper model `ggml-small.bin` is still downloaded on demand from the
UI. On macOS these tools are still looked up in `PATH` / `WHISPER_BIN`.

**macOS 11+, Apple Silicon.** Download `Instanal_<version>_aarch64.dmg` and
verify it against `SHA256SUMS-macos-arm64.txt`. The build is ad-hoc signed but
not notarized, so Gatekeeper shows “developer cannot be verified”: open
**System Settings → Privacy & Security → Open Anyway**. If macOS says the app is
damaged, clear the quarantine flag:

```bash
xattr -dr com.apple.quarantine /Applications/Instanal.app
open /Applications/Instanal.app
```

Intel Macs are not part of the current releases.

```bash
shasum -a 256 -c SHA256SUMS-macos-arm64.txt
```

**From source.** You need Rust 1.85+, Node.js 22.12+ and a native toolchain.

```powershell
npm --prefix desktop/ui ci
npm --prefix desktop/ui run dev
# in a second terminal:
cargo run --manifest-path desktop/src-tauri/Cargo.toml
```

Checks and tests:

```powershell
cargo test --manifest-path desktop/Cargo.toml
cargo fmt --manifest-path desktop/Cargo.toml --all -- --check
cargo clippy --manifest-path desktop/Cargo.toml --workspace --all-targets -- -D warnings
npm --prefix desktop/ui run typecheck
npm --prefix desktop/ui test
npm --prefix desktop/ui run build
```

## Your first chat

1. Click **+** in the sidebar: the app opens a separate browser profile and
   asks you to sign in to Instagram.
2. Wait for the chat list and press **Stop recording**.
3. Pick one chat and a period, then press **Load 1 chat**.
4. Open the card: charts are already computed from the local database.

Re-import updates known records without deleting saved attachments or
reactions. A conversation can be removed from the local database.

## Privacy

- HAR files, the SQLite database, backups and the browser profile stay on disk.
- The repository contains no real exports or real conversations. Tests, demos,
  screenshots and GIFs use synthetic data.
- No telemetry and no account are required.
- The update check contacts GitHub Releases once at startup (it can be turned off
  in settings) and sends only the current app version; conversations, names and
  identifiers are not sent.
- AI analysis is off until you configure a provider and enable it. Only
  aggregate metrics for the selected period leave the app; message texts,
  names, usernames and identifiers do not.
- API keys live in the system keyring, not in the database or Git.
- The CLI diagnostic report contains aggregates and problem codes, not message
  content.

Details: [INSTAGRAM_CAPTURE.md](docs/desktop/INSTAGRAM_CAPTURE.md),
[ROADMAP.md](docs/desktop/ROADMAP.md).

## Demo

The browser preview (`npm --prefix desktop/ui run dev`) runs on synthetic chats
from `desktop/ui/src/features/friends/demo.ts`: two personal conversations and a
group chat spanning a year. Import in preview mode is an emulation: invented
chats are shown and no real file picker or browser profile is opened.

The README GIF is recorded from the desktop build against a separate synthetic
library. The clip opens on an empty library, imports invented chats, shows the
collapsible sidebar and friend similarity by Reel topics, and finishes with a
real AI provider request. Only aggregate metrics are sent, never message texts,
names or identifiers. The real database, HAR files and browser profile are not
opened during recording.

```powershell
npm --prefix desktop/ui run demo:gif:desktop   # English GIF from the desktop app
npm --prefix desktop/ui run demo:gif           # preview variant with the import demo
```

## Architecture

| Layer | Technology |
| --- | --- |
| Desktop shell | Tauri 2, Rust |
| Core | `instanal-core`: HAR parsing, normalisation, metrics, SQLite |
| CLI | `instanal-cli`: diagnostics, import, export, messages |
| UI | React 19, TypeScript strict, Fluent UI v9, ECharts, Vite |
| Local data | SQLite |
| Export | Standalone HTML, DOCX/PDF for analyses |
| AI | OpenAI-compatible provider, opt-in |

```text
instanal/
├── desktop/
│   ├── crates/instanal-core/   # parsing, metrics, SQLite
│   ├── crates/instanal-cli/    # diagnostics and import
│   ├── src-tauri/              # Tauri shell and IPC
│   └── ui/                     # React frontend
├── docs/desktop/               # roadmap, frontend, dashboards, releases
└── docs/assets/                # README demo GIF
```

Engineering rules and invariants: [AGENTS.md](AGENTS.md).

## Contributing

Ideas, bug reports, translations and code are welcome. The integration branch is
`develop`; changes arrive through short-lived branches and pass the checks
above. Commits follow Conventional Commits (`feat(desktop): ...`).

Do not attach real HAR files, databases or screenshots of personal chats to an
issue or a test. Use the synthetic demo instead.

## License

[MIT](LICENSE) © Grigoriy Marakov.

The original Java/Superset prototype was removed from the working tree and is
available only in Git history.
