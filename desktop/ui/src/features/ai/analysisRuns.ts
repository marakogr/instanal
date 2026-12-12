import { useCallback, useSyncExternalStore } from 'react';
import type { AnalysisMode, AnalysisRecord } from '../../data/native';
import { aiErrorText } from './errors';

export type AnalysisRunStatus = 'idle' | 'running' | 'done' | 'error';

export interface AnalysisRunState {
  status: AnalysisRunStatus;
  result: AnalysisRecord | null;
  error: string | null;
}

const IDLE: AnalysisRunState = { status: 'idle', result: null, error: null };
const states = new Map<string, AnalysisRunState>();
const listeners = new Map<string, Set<() => void>>();

/**
 * Analysis runs live outside the tab component. Leaving the tab therefore no
 * longer hides the spinner: the request keeps running and the next mount reads
 * the same state, so the loader and the finished result are still visible.
 */
export function analysisRunKey(
  kind: 'conversation' | 'comparison',
  conversationId?: string,
): string {
  return `${kind}:${conversationId ?? 'all'}`;
}

export function getAnalysisRun(key: string): AnalysisRunState {
  return states.get(key) ?? IDLE;
}

export function subscribeAnalysisRun(
  key: string,
  listener: () => void,
): () => void {
  const current = listeners.get(key) ?? new Set<() => void>();
  current.add(listener);
  listeners.set(key, current);
  return () => {
    current.delete(listener);
    if (current.size === 0) listeners.delete(key);
  };
}

function emit(key: string) {
  for (const listener of listeners.get(key) ?? []) listener();
}

export async function startAnalysisRun(
  key: string,
  mode: AnalysisMode,
  run: (mode: AnalysisMode) => Promise<AnalysisRecord>,
): Promise<void> {
  if (getAnalysisRun(key).status === 'running') return;
  states.set(key, { status: 'running', result: null, error: null });
  emit(key);
  try {
    const result = await run(mode);
    states.set(key, { status: 'done', result, error: null });
  } catch (reason) {
    states.set(key, {
      status: 'error',
      result: null,
      error: aiErrorText(reason),
    });
  }
  emit(key);
}

/**
 * Takes the finished state once, so a later remount does not open the same
 * result again. Running runs are returned as null and stay untouched.
 */
export function consumeAnalysisRun(key: string): AnalysisRunState | null {
  const state = states.get(key);
  if (!state || state.status === 'idle' || state.status === 'running')
    return null;
  states.set(key, IDLE);
  emit(key);
  return state;
}

export function useAnalysisRun(key: string): AnalysisRunState {
  const subscribe = useCallback(
    (listener: () => void) => subscribeAnalysisRun(key, listener),
    [key],
  );
  const snapshot = useCallback(() => getAnalysisRun(key), [key]);
  return useSyncExternalStore(subscribe, snapshot);
}
