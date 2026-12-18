/**
 * Token pricing and peak/off-peak detection.
 *
 * DeepSeek bills `deepseek-flash` at half price outside weekday peak hours.
 * Peak is 01:00-04:00 and 06:00-10:00 UTC on weekdays; weekends are off-peak.
 * Rates are USD per 1M tokens.
 */
export const PRICES = {
  'deepseek-flash': {
    offPeak: { inputMiss: 0.15, inputHit: 0.003, output: 0.6 },
    peak: { inputMiss: 0.3, inputHit: 0.006, output: 1.2 },
  },
  'deepseek-v4-pro': {
    offPeak: { inputMiss: 0.66, inputHit: 0.022, output: 1.98 },
    peak: { inputMiss: 1.32, inputHit: 0.044, output: 3.96 },
  },
};

export function isPeak(at = new Date()) {
  const day = at.getUTCDay();
  if (day === 0 || day === 6) return false;
  const hour = at.getUTCHours();
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

export function rates(model, at = new Date()) {
  const entry = PRICES[model];
  if (!entry) throw new Error(`unknown model pricing: ${model}`);
  return isPeak(at) ? entry.peak : entry.offPeak;
}

/**
 * Cost of one provider reply. Uses cache hit/miss split when the provider
 * reports it; otherwise every prompt token is billed as a cache miss.
 */
export function costOf(model, usage, at = new Date()) {
  const rate = rates(model, at);
  const prompt = Number(usage.prompt_tokens ?? 0);
  const hit = Number(usage.prompt_cache_hit_tokens ?? 0);
  const miss = Number.isFinite(Number(usage.prompt_cache_miss_tokens))
    ? Number(usage.prompt_cache_miss_tokens)
    : Math.max(prompt - hit, 0);
  const output = Number(usage.completion_tokens ?? 0);
  const inputCost = (miss * rate.inputMiss + hit * rate.inputHit) / 1e6;
  const outputCost = (output * rate.output) / 1e6;
  return {
    input: inputCost,
    output: outputCost,
    total: inputCost + outputCost,
    tier: isPeak(at) ? 'peak' : 'off-peak',
    reasoning_tokens: Number(usage.completion_tokens_details?.reasoning_tokens ?? 0),
  };
}

export function sumCosts(list) {
  return list.reduce(
    (acc, item) => ({
      input: acc.input + item.input,
      output: acc.output + item.output,
      total: acc.total + item.total,
    }),
    { input: 0, output: 0, total: 0 },
  );
}
