import assert from 'node:assert/strict';
import test from 'node:test';

import { describeProviderError, errorCode, isRetryable } from '../src/classify.mjs';

const withCause = (code, name = 'TypeError') => {
  const error = new TypeError('fetch failed');
  error.name = name;
  error.cause = { code };
  return error;
};

test('tls interception is reported instead of retried', () => {
  const error = withCause('SELF_SIGNED_CERT_IN_CHAIN');
  assert.equal(errorCode(error), 'SELF_SIGNED_CERT_IN_CHAIN');
  assert.equal(isRetryable(error), false);
  assert.match(describeProviderError(error), /TLS interception.*SELF_SIGNED_CERT_IN_CHAIN/);
});

test('transient network faults are retryable', () => {
  assert.equal(isRetryable(withCause('ECONNRESET')), true);
  assert.equal(isRetryable(withCause('UND_ERR_SOCKET')), true);
});

test('http status decides retries for provider replies', () => {
  assert.equal(isRetryable({ status: 429 }), true);
  assert.equal(isRetryable({ status: 503 }), true);
  assert.equal(isRetryable({ status: 400 }), false);
  assert.equal(isRetryable({ status: 401 }), false);
});

test('timeouts are retryable but never loop forever', () => {
  const timeout = Object.assign(new Error('aborted due to timeout'), { name: 'TimeoutError' });
  assert.equal(isRetryable(timeout), true);
  assert.equal(describeProviderError(timeout), 'aborted due to timeout');
});
