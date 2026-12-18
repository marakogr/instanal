import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
let resolved = null;

/**
 * yt-dlp may be a standalone binary or a python module. The pilot accepts
 * either; the resolved command is cached for the whole run.
 */
export async function resolveYtdlp() {
  if (resolved) return resolved;
  const candidates = [];
  if (process.env.YTDLP) candidates.push({ file: process.env.YTDLP, prefix: [] });
  candidates.push({ file: 'yt-dlp', prefix: [] });
  candidates.push({ file: process.env.PYTHON || 'python', prefix: ['-m', 'yt_dlp'] });
  for (const candidate of candidates) {
    try {
      await run(candidate.file, [...candidate.prefix, '--version'], {
        windowsHide: true,
        timeout: 30_000,
      });
      resolved = candidate;
      return candidate;
    } catch {
      // try the next candidate
    }
  }
  throw new Error('yt-dlp not found: install it (pip install yt-dlp) or set YTDLP');
}

async function call(args, timeout) {
  const tool = await resolveYtdlp();
  const { stdout } = await run(tool.file, [...tool.prefix, '--no-warnings', ...args], {
    windowsHide: true,
    timeout,
    maxBuffer: 32 * 1024 * 1024,
    encoding: 'utf8',
  });
  return stdout;
}

/** Public metadata of one reel: caption, author, metrics, dimensions. */
export async function fetchMetadata(url, timeout = 120_000) {
  const stdout = await call(['--dump-single-json', '--no-playlist', url], timeout);
  return JSON.parse(stdout);
}

/** Downloads the public cover image. Covers are small and only used for vision. */
export async function downloadCover(url, targetPath) {
  const { writeFile } = await import('node:fs/promises');
  const response = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0', accept: 'image/*' },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`cover ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  await writeFile(targetPath, buffer);
  return { path: targetPath, bytes: buffer.length };
}

/** Downloads the best available format into `${target}.<ext>` and returns the file path. */
export async function downloadVideo(url, targetBase, timeout = 300_000) {
  const { readdir, stat } = await import('node:fs/promises');
  const { dirname, basename, join } = await import('node:path');
  await call(
    ['--no-playlist', '-f', 'best[ext=mp4]/best', '-o', `${targetBase}.%(ext)s`, url],
    timeout,
  );
  const dir = dirname(targetBase);
  const stem = basename(targetBase);
  const entries = await readdir(dir);
  const match = entries.find((name) => name === stem || name.startsWith(`${stem}.`));
  if (!match) throw new Error('download finished but no media file was found');
  const path = join(dir, match);
  const info = await stat(path);
  return { path, bytes: info.size };
}
