import { requestBody, parseAnswer } from './prompt.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TLS_CODES = new Set([
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
]);

export function errorCode(error) {
  return error?.cause?.code || error?.code || '';
}

export function isRetryable(error) {
  if (TLS_CODES.has(errorCode(error))) return false;
  if (error?.status) return error.status === 429 || error.status >= 500;
  // undici surfaces resets, DNS and TLS problems as a generic TypeError with a cause.
  return (
    error?.name === 'TypeError' ||
    error?.name === 'AbortError' ||
    error?.name === 'TimeoutError' ||
    Boolean(error?.cause)
  );
}

export function describeProviderError(error) {
  const code = errorCode(error);
  const base = String(error?.message ?? error);
  if (TLS_CODES.has(code)) {
    return `TLS interception (${code}): проверьте прокси или антивирус`;
  }
  return code ? `${base} (${code})` : base;
}

async function once({ baseUrl, apiKey, model, schema, payload, thinking, image, timeout }) {
  const started = Date.now();
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(requestBody({ model, schema, payload, thinking, image })),
    signal: AbortSignal.timeout(timeout),
  });
  const at = new Date();
  const text = await response.text();
  if (!response.ok) {
    const error = new Error(`provider ${response.status}: ${text.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  const reply = JSON.parse(text);
  const answer = reply.choices?.[0]?.message?.content ?? '';
  return {
    at,
    elapsedMs: Date.now() - started,
    usage: reply.usage ?? {},
    model: reply.model ?? model,
    ...parseAnswer(answer),
  };
}

/**
 * One classification call with bounded retries for network errors, 429 and 5xx.
 * The key is never logged or persisted.
 */
export async function classify({ attempts = 4, timeout = 180_000, ...input }) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await once({ ...input, timeout });
      return { ...result, attempts: attempt };
    } catch (error) {
      last = error;
      if (!isRetryable(error) || attempt === attempts) break;
      // A hung request is worth one retry, not four three-minute waits.
      if (error?.name === 'TimeoutError' && attempt >= 2) break;
      await sleep(1000 * 3 ** (attempt - 1) + Math.floor(Math.random() * 400));
    }
  }
  const error = new Error(describeProviderError(last));
  error.status = last?.status;
  error.attempts = attempts;
  throw error;
}
