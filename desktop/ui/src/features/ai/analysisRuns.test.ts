import { describe, expect, it, vi } from 'vitest';
import type { AnalysisRecord } from '../../data/native';
import {
  analysisRunKey,
  consumeAnalysisRun,
  getAnalysisRun,
  startAnalysisRun,
  subscribeAnalysisRun,
} from './analysisRuns';

const record: AnalysisRecord = {
  id: 7,
  kind: 'conversation',
  conversation_id: 'chat',
  targets: ['chat'],
  mode: 'detailed',
  period: 'all',
  timezone: 'Europe/Moscow',
  granularity: 'week',
  provider: 'open_code_go',
  model: 'test',
  body: 'Готово',
  created_at: 1,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('analysis runs', () => {
  it('keeps running after the tab is unmounted and exposes the result on return', async () => {
    const key = analysisRunKey('conversation', 'persist-test');
    const pending = deferred<AnalysisRecord>();
    const listener = vi.fn();
    const unsubscribe = subscribeAnalysisRun(key, listener);

    const run = startAnalysisRun(key, 'detailed', () => pending.promise);
    expect(getAnalysisRun(key).status).toBe('running');
    expect(listener).toHaveBeenCalled();

    pending.resolve(record);
    await run;

    expect(getAnalysisRun(key)).toMatchObject({
      status: 'done',
      result: record,
    });
    expect(consumeAnalysisRun(key)).toMatchObject({
      status: 'done',
      result: record,
    });
    expect(getAnalysisRun(key).status).toBe('idle');
    unsubscribe();
  });

  it('reports a provider error and ignores a second concurrent run', async () => {
    const key = analysisRunKey('comparison', 'error-test');
    const run = vi.fn(async () => {
      throw 'ai_timeout';
    });

    await startAnalysisRun(key, 'brief', run);
    expect(getAnalysisRun(key).status).toBe('error');
    expect(getAnalysisRun(key).error).toContain('60 секунд');

    const first = deferred<AnalysisRecord>();
    const firstRun = startAnalysisRun(key, 'brief', () => first.promise);
    const second = vi.fn(async () => record);
    await startAnalysisRun(key, 'brief', second);
    expect(second).not.toHaveBeenCalled();

    first.resolve(record);
    await firstRun;
    expect(getAnalysisRun(key).status).toBe('done');
  });
});
