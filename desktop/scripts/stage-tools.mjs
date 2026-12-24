// Stages bundled external tools for the packaged Windows app.
//
// Run from `desktop/` (the Tauri beforeBuildCommand does this automatically).
// Downloads are cached under `src-tauri/target/tool-cache`; staged files live in
// `src-tauri/resources/tools` and are bundled as Tauri resources.
//
//   ffmpeg + ffprobe  — BtbN FFmpeg-Builds (GPL shared build)
//   yt-dlp            — pinned official release binary
//   whisper-cli       — pinned whisper.cpp Windows x64 build + its DLLs
//
// The Whisper model (`ggml-small.bin`) is still downloaded on demand into the
// app data folder, not shipped in the installer.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'src-tauri', 'resources', 'tools');
const CACHE = path.join(ROOT, 'src-tauri', 'target', 'tool-cache');

const FFMPEG_URL =
  process.env.INSTANAL_FFMPEG_URL ??
  'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl-shared.zip';
const YTDLP_VERSION = '2026.12.12';
const YTDLP_URL =
  process.env.INSTANAL_YTDLP_URL ??
  `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/yt-dlp.exe`;
const WHISPER_URL =
  process.env.INSTANAL_WHISPER_URL ??
  'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip';

function fail(message) {
  console.error(`stage-tools: ${message}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) fail(`${command}: ${result.error.message}`);
  if (result.status !== 0) {
    fail(`${command} exited with ${result.status}\n${result.stderr ?? ''}`);
  }
  return result.stdout ?? '';
}

const CURL = process.platform === 'win32' ? 'curl.exe' : 'curl';

async function download(url, target, label) {
  if (existsSync(target)) {
    const info = await fs.stat(target);
    if (info.size > 0) return;
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  const partial = `${target}.part`;
  await fs.rm(partial, { force: true });
  console.log(`stage-tools: downloading ${label}...`);
  run(CURL, [
    '-fL',
    '--retry',
    '3',
    '--connect-timeout',
    '30',
    '--max-time',
    '900',
    '-sS',
    '-o',
    partial,
    url,
  ]);
  const info = await fs.stat(partial).catch(() => null);
  if (!info || info.size === 0) {
    await fs.rm(partial, { force: true });
    fail(`${label}: download produced no file`);
  }
  await fs.rename(partial, target);
}

async function extractZip(zip, dest) {
  await fs.rm(dest, { recursive: true, force: true });
  await fs.mkdir(dest, { recursive: true });
  if (process.platform === 'win32') {
    run('tar.exe', ['-xf', zip, '-C', dest]);
  } else {
    run('unzip', ['-q', zip, '-d', dest]);
  }
}

async function walk(dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

async function findFile(dir, name) {
  const match = (await walk(dir)).find(
    (file) => path.basename(file).toLowerCase() === name.toLowerCase(),
  );
  if (!match) fail(`expected ${name} inside ${dir}`);
  return match;
}

async function copyLicenseFiles(files, targetDir, prefix = '') {
  for (const file of files) {
    const base = path.basename(file).toLowerCase();
    if (/^(license|copying|notice)(\.|$)/.test(base)) {
      await fs.copyFile(file, path.join(targetDir, `${prefix}${path.basename(file)}`));
    }
  }
}

async function verify(bin, args, label) {
  const result = spawnSync(bin, args, {
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    fail(`${label} failed to run: ${result.error?.message ?? result.stderr}`);
  }
  const first = (result.stdout || result.stderr || '').split(/\r?\n/)[0];
  console.log(`stage-tools: ${label} OK${first ? ` — ${first}` : ''}`);
}

await fs.rm(OUT, { recursive: true, force: true });
await fs.mkdir(OUT, { recursive: true });
await fs.mkdir(CACHE, { recursive: true });

if (process.platform !== 'win32') {
  await fs.writeFile(
    path.join(OUT, 'README.txt'),
    'Bundled Windows tools are not included in this platform build.\n',
    'utf8',
  );
  console.log('stage-tools: non-Windows build; bundled tools skipped');
  process.exit(0);
}

// --- ffmpeg + ffprobe (shared build, DLLs next to the executables) ---
const ffZip = path.join(CACHE, 'ffmpeg-shared.zip');
await download(FFMPEG_URL, ffZip, 'FFmpeg shared build');
const ffExtract = path.join(CACHE, 'ffmpeg');
await extractZip(ffZip, ffExtract);
const ffmpegExe = await findFile(ffExtract, 'ffmpeg.exe');
const ffprobeExe = await findFile(ffExtract, 'ffprobe.exe');
const ffDir = path.dirname(ffmpegExe);
const ffOut = path.join(OUT, 'ffmpeg');
await fs.mkdir(ffOut, { recursive: true });
await fs.copyFile(ffmpegExe, path.join(ffOut, 'ffmpeg.exe'));
await fs.copyFile(ffprobeExe, path.join(ffOut, 'ffprobe.exe'));
for (const file of await fs.readdir(ffDir)) {
  if (file.toLowerCase().endsWith('.dll')) {
    await fs.copyFile(path.join(ffDir, file), path.join(ffOut, file));
  }
}
await copyLicenseFiles(await walk(ffExtract), ffOut);
await verify(path.join(ffOut, 'ffmpeg.exe'), ['-version'], 'ffmpeg');
await verify(path.join(ffOut, 'ffprobe.exe'), ['-version'], 'ffprobe');

// --- yt-dlp ---
const ytOut = path.join(OUT, 'yt-dlp');
await fs.mkdir(ytOut, { recursive: true });
await download(YTDLP_URL, path.join(CACHE, `yt-dlp-${YTDLP_VERSION}.exe`), 'yt-dlp');
await fs.copyFile(
  path.join(CACHE, `yt-dlp-${YTDLP_VERSION}.exe`),
  path.join(ytOut, 'yt-dlp.exe'),
);
const licensePath = path.join(ytOut, 'LICENSE');
if (!existsSync(licensePath)) {
  try {
    run(CURL, [
      '-fsSL',
      '--retry',
      '2',
      '--connect-timeout',
      '20',
      '-o',
      licensePath,
      `https://raw.githubusercontent.com/yt-dlp/yt-dlp/${YTDLP_VERSION}/LICENSE`,
    ]);
  } catch {
    await fs.rm(licensePath, { force: true });
  }
}
await verify(path.join(ytOut, 'yt-dlp.exe'), ['--version'], 'yt-dlp');

// --- whisper.cpp CLI + DLLs ---
const whisperZip = path.join(CACHE, 'whisper-win64.zip');
await download(WHISPER_URL, whisperZip, 'whisper.cpp Windows build');
const whisperExtract = path.join(CACHE, 'whisper');
await extractZip(whisperZip, whisperExtract);
const whisperExe = await findFile(whisperExtract, 'whisper-cli.exe');
const whisperDir = path.dirname(whisperExe);
const whisperOut = path.join(OUT, 'whisper');
await fs.mkdir(whisperOut, { recursive: true });
await fs.copyFile(whisperExe, path.join(whisperOut, 'whisper-cli.exe'));
for (const file of await fs.readdir(whisperDir)) {
  if (file.toLowerCase().endsWith('.dll')) {
    await fs.copyFile(path.join(whisperDir, file), path.join(whisperOut, file));
  }
}
await copyLicenseFiles(await walk(whisperExtract), whisperOut);
await verify(path.join(whisperOut, 'whisper-cli.exe'), ['--help'], 'whisper-cli');

const files = await walk(OUT);
let bytes = 0;
for (const file of files) bytes += (await fs.stat(file)).size;
console.log(
  `stage-tools: ${files.length} entries, ${Math.round(bytes / 1024 / 1024)} MB staged`,
);
