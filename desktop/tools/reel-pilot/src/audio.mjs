import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export async function probe(mediaPath) {
  const { stdout } = await run(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration,size',
      '-show_entries',
      'stream=codec_type,width,height,channels',
      '-of',
      'json',
      mediaPath,
    ],
    { windowsHide: true, timeout: 60_000, encoding: 'utf8' },
  );
  const data = JSON.parse(stdout);
  const video = (data.streams ?? []).find((stream) => stream.codec_type === 'video') ?? {};
  const audio = (data.streams ?? []).find((stream) => stream.codec_type === 'audio') ?? null;
  return {
    durationSec: Number(data.format?.duration ?? 0) || null,
    width: video.width ?? null,
    height: video.height ?? null,
    hasAudio: Boolean(audio),
    audioChannels: audio?.channels ?? 0,
  };
}

/** 16 kHz mono PCM, the shape every Whisper implementation expects. */
export async function extractWav(mediaPath, wavPath) {
  await run(
    'ffmpeg',
    ['-y', '-v', 'error', '-i', mediaPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wavPath],
    { windowsHide: true, timeout: 300_000 },
  );
  return wavPath;
}
