#!/usr/bin/env node
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { fetchMetadata, downloadVideo, downloadCover } from './ytdlp.mjs';
import { probe, extractWav } from './audio.mjs';
import { transcribe } from './asr.mjs';
import { classify } from './classify.mjs';
import { buildPayload, shouldAttachCover } from './prompt.mjs';
import { costOf } from './cost.mjs';
import { ReelStore, readRecords } from './store.mjs';
import { reelsFromDb, reelsFromFile } from './sources.mjs';
import { latest, summarize, toMarkdown } from './report.mjs';

const DEFAULTS = {
  limit: 10,
  out: '.reel-pilot',
  model: 'deepseek-flash',
  schema: 'full',
  asr: 'python',
  'asr-model': 'small',
  threads: 8,
  'base-url': 'https://api.deepseek.com',
  'max-attempts': 4,
  media: 'video',
  extrapolate: 0,
  thinking: false,
  vision: 'off',
  'keep-media': false,
  'dry-run': false,
};

export function parseArgs(argv) {
  const args = { ...DEFAULTS };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const name = token.slice(2);
    if (name in DEFAULTS && typeof DEFAULTS[name] === 'boolean') {
      args[name] = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`missing value for --${name}`);
    }
    args[name] = value;
    index += 1;
  }
  args.limit = Number(args.limit);
  args.threads = Number(args.threads);
  args.extrapolate = Number(args.extrapolate);
  args['max-attempts'] = Number(args['max-attempts']);
  if (!['video', 'none'].includes(args.media)) {
    throw new Error('--media must be video or none');
  }
  if (!['off', 'always', 'auto'].includes(args.vision)) {
    throw new Error('--vision must be off, always or auto');
  }
  return args;
}

function apiKey() {
  const key = process.env.REEL_PILOT_API_KEY || process.env.DS_KEY;
  if (!key) throw new Error('set REEL_PILOT_API_KEY or DS_KEY');
  return key;
}

async function loadSources(args) {
  if (args['from-db']) {
    return reelsFromDb({
      dbPath: args['from-db'],
      sender: args.sender,
      conversationId: args.conversation,
      limit: args.limit,
    });
  }
  if (args.urls) {
    const items = await reelsFromFile(args.urls);
    return items.slice(0, args.limit);
  }
  throw new Error('pass --urls <file> or --from-db <instanal.sqlite>');
}

const UNAVAILABLE = /isn't available|is not available|unavailable|login required|HTTP Error 404|not authorized/i;

async function processReel({ item, args, dirs, key }) {
  const record = {
    code: item.code,
    url: item.url,
    status: 'unknown',
    fetched_at: new Date().toISOString(),
  };
  const mediaPath = join(dirs.media, `${item.code}.mp4`);
  const wavPath = join(dirs.media, `${item.code}.wav`);
  try {
    let meta;
    try {
      meta = await fetchMetadata(item.url);
    } catch (error) {
      const message = String(error.message ?? error);
      record.status = UNAVAILABLE.test(message) ? 'unavailable' : 'error';
      record.reason = message.slice(0, 200);
      return record;
    }

    record.meta = {
      author: meta.uploader ?? null,
      caption: meta.description ?? null,
      likes: meta.like_count ?? null,
      comments: meta.comment_count ?? null,
      posted_at: meta.timestamp ? new Date(meta.timestamp * 1000).toISOString() : null,
    };

    let info = null;
    let image = null;
    let mediaFile = null;
    if (args.media === 'video') {
      const download = await downloadVideo(item.url, mediaPath.replace(/\.mp4$/, ''));
      mediaFile = download.path;
      record.media = { bytes: download.bytes };
      info = await probe(download.path);
      record.media.width = info.width;
      record.media.height = info.height;
      record.media.duration_sec = info.durationSec;
      record.media.has_audio = info.hasAudio;
    } else {
      record.media = { skipped: 'metadata_only', duration_sec: meta.duration ?? null };
    }

    if (args.asr === 'python' && info?.hasAudio) {
      await extractWav(mediaFile, wavPath);
      const result = await transcribe(wavPath, {
        model: args['asr-model'],
        threads: args.threads,
      });
      record.asr = {
        model: result.model,
        lang: result.lang,
        lang_prob: result.lang_prob,
        audio_seconds: result.audio_seconds,
        asr_seconds: result.asr_seconds,
        chars: result.transcript.length,
        transcript: result.transcript,
        segments: result.segments,
      };
    } else if (args.asr === 'python') {
      record.asr = { skipped: 'no_audio' };
    }

    const attachCover = shouldAttachCover({
      mode: args.vision,
      media: args.media,
      hasAudio: info?.hasAudio,
      transcriptChars: record.asr?.transcript?.length ?? 0,
    });
    if (attachCover && meta.thumbnail) {
      const coverPath = join(dirs.media, `${item.code}.jpg`);
      const cover = await downloadCover(meta.thumbnail, coverPath);
      const bytes = await readFile(coverPath);
      image = { mime: 'image/jpeg', base64: bytes.toString('base64') };
      record.cover = { bytes: cover.bytes };
    }

    const payload = buildPayload({
      url: item.url,
      meta,
      transcript: record.asr?.transcript ?? null,
      durationSec: info?.durationSec ?? meta.duration ?? null,
    });
    const reply = await classify({
      baseUrl: args['base-url'],
      apiKey: key,
      model: args.model,
      schema: args.schema,
      payload,
      thinking: args.thinking,
      attempts: args['max-attempts'],
      image,
    });
    record.usage = reply.usage;
    record.analysis = {
      json: reply.json,
      raw: reply.raw,
      elapsed_ms: reply.elapsedMs,
      model: reply.model,
      attempts: reply.attempts,
    };
    record.cost = costOf(args.model, reply.usage, reply.at);
    record.status = 'ok';
  } catch (error) {
    record.status = 'error';
    record.reason = String(error.message ?? error).slice(0, 200);
  } finally {
    if (!args['keep-media']) {
      await rm(mediaPath, { force: true });
      await rm(wavPath, { force: true });
      await rm(join(dirs.media, `${item.code}.jpg`), { force: true });
      record.media_deleted = true;
    }
  }
  return record;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const items = await loadSources(args);
  const outDir = resolve(args.out);
  const dirs = {
    media: join(outDir, 'media'),
    store: join(outDir, 'reels.jsonl'),
  };
  await mkdir(dirs.media, { recursive: true });

  if (args['dry-run']) {
    console.log(JSON.stringify({ planned: items.length, codes: items.map((i) => i.code) }, null, 2));
    return;
  }

  const key = apiKey();
  const store = await ReelStore.open(dirs.store);

  for (const [index, item] of items.entries()) {
    const label = `[${index + 1}/${items.length}] ${item.code}`;
    if (store.has(item.code)) {
      console.log(`${label} skip (already stored)`);
      continue;
    }
    const started = Date.now();
    const record = await processReel({ item, args, dirs, key });
    record.total_ms = Date.now() - started;
    await store.add(record);
    const usage = record.usage ?? {};
    const cost = record.cost ? `$${record.cost.total.toFixed(6)}` : '-';
    console.log(
      `${label} ${record.status} topic=${record.analysis?.json?.topic ?? '-'} ` +
        `in=${usage.prompt_tokens ?? 0} out=${usage.completion_tokens ?? 0} ${cost} ` +
        `${Math.round(record.total_ms / 100) / 10}s`,
    );
    if (record.status !== 'ok') console.log(`    reason: ${record.reason}`);
  }

  const all = latest(await readRecords(dirs.store));
  const summary = summarize(all, { extrapolateTo: args.extrapolate || undefined });
  await writeFile(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  await writeFile(join(outDir, 'summary.md'), toMarkdown(summary, all), 'utf8');
  console.log('');
  console.log(toMarkdown(summary, all));
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (entry === import.meta.url) {
  main().catch((error) => {
    console.error(`fatal: ${error.message}`);
    process.exitCode = 1;
  });
}
