import { sumCosts } from './cost.mjs';

/** One row per reel: the last attempt wins, so retries replace failures. */
export function latest(records) {
  const byCode = new Map();
  for (const row of records) byCode.set(row.code, row);
  return [...byCode.values()];
}

export function summarize(records, { extrapolateTo } = {}) {
  const done = records.filter((row) => row.status === 'ok');
  const failed = records.filter((row) => row.status !== 'ok');
  const unavailable = failed.filter((row) => row.status === 'unavailable').length;
  const costs = done.filter((row) => row.cost).map((row) => row.cost);
  const totals = sumCosts(costs);

  const tokens = done.reduce(
    (acc, row) => {
      const usage = row.usage ?? {};
      acc.prompt += Number(usage.prompt_tokens ?? 0);
      acc.completion += Number(usage.completion_tokens ?? 0);
      acc.reasoning += Number(usage.completion_tokens_details?.reasoning_tokens ?? 0);
      acc.cached += Number(usage.prompt_cache_hit_tokens ?? 0);
      return acc;
    },
    { prompt: 0, completion: 0, reasoning: 0, cached: 0 },
  );

  const mediaBytes = records.reduce((sum, row) => sum + Number(row.media?.bytes ?? 0), 0);
  const audioSeconds = done.reduce((sum, row) => sum + Number(row.asr?.audio_seconds ?? 0), 0);
  const asrSeconds = done.reduce((sum, row) => sum + Number(row.asr?.asr_seconds ?? 0), 0);
  const llmMs = done.reduce((sum, row) => sum + Number(row.analysis?.elapsed_ms ?? 0), 0);

  const perReel = done.length ? totals.total / done.length : 0;
  const tokensPerReel = done.length ? (tokens.prompt + tokens.completion) / done.length : 0;
  const classified = done.filter((row) => row.analysis?.json?.topic).length;

  return {
    total: records.length,
    ok: done.length,
    failed: failed.length,
    unavailable,
    failures: failed.map((row) => ({ code: row.code, status: row.status, reason: row.reason ?? null })),
    tokens,
    tokens_per_reel: Math.round(tokensPerReel),
    topics: {
      classified,
      missing: done.length - classified,
      coverage: done.length ? Number((classified / done.length).toFixed(3)) : 0,
    },
    cost: totals,
    cost_per_reel: perReel,
    extrapolation:
      extrapolateTo && done.length
        ? {
            reels: extrapolateTo,
            cost: perReel * extrapolateTo,
            tokens: Math.round(tokensPerReel * extrapolateTo),
          }
        : null,
    media_bytes: mediaBytes,
    audio_seconds: Number(audioSeconds.toFixed(1)),
    asr_seconds: Number(asrSeconds.toFixed(1)),
    asr_realtime_factor: asrSeconds ? Number((audioSeconds / asrSeconds).toFixed(2)) : null,
    llm_seconds: Number((llmMs / 1000).toFixed(1)),
  };
}

export function toMarkdown(summary, records) {
  const money = (value) => `$${value.toFixed(6)}`;
  const lines = [
    '# Reel pilot summary',
    '',
    `Reels: ${summary.ok} ok, ${summary.failed} failed of ${summary.total}.`,
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| Prompt tokens | ${summary.tokens.prompt} |`,
    `| Completion tokens | ${summary.tokens.completion} |`,
    `| Reasoning tokens | ${summary.tokens.reasoning} |`,
    `| Cached prompt tokens | ${summary.tokens.cached} |`,
    `| Tokens per reel | ${summary.tokens_per_reel} |`,
    `| Topic coverage | ${summary.topics.classified}/${summary.ok} (${Math.round(summary.topics.coverage * 100)}%) |`,
    `| Cost total | ${money(summary.cost.total)} |`,
    `| Cost per reel | ${money(summary.cost_per_reel)} |`,
    `| Media downloaded | ${(summary.media_bytes / 1024 / 1024).toFixed(1)} MB |`,
    `| Audio transcribed | ${summary.audio_seconds} s |`,
    `| ASR wall time | ${summary.asr_seconds} s |`,
    `| ASR realtime factor | ${summary.asr_realtime_factor}x |`,
    `| LLM wall time | ${summary.llm_seconds} s |`,
  ];
  if (summary.extrapolation) {
    lines.push(
      `| Projected for ${summary.extrapolation.reels} reels | ${summary.extrapolation.cost.toFixed(2)} USD, ${summary.extrapolation.tokens} tokens |`,
    );
  }
  lines.push('', '| Reel | Status | Topic | In | Out | Cost | ASR s |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const row of records) {
    const usage = row.usage ?? {};
    lines.push(
      `| ${row.code} | ${row.status} | ${row.analysis?.json?.topic ?? '-'} | ${usage.prompt_tokens ?? 0} | ${usage.completion_tokens ?? 0} | ${row.cost ? money(row.cost.total) : '-'} | ${row.asr?.asr_seconds ?? '-'} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}
