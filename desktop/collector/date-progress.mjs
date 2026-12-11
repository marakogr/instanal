export function datePercent(startMs, oldestMs, fromMs, reason = null) {
  if (reason === 'date_reached' || reason === 'history_start') return 100;
  if (![startMs, oldestMs, fromMs].every(Number.isSafeInteger)) return null;
  if (startMs <= fromMs) return 0;
  const fraction = (startMs - oldestMs) / (startMs - fromMs);
  // A page reaching the date is not complete until the loading loop confirms it.
  return Math.max(0, Math.min(99, Math.floor(fraction * 100)));
}

export function progressEvent(state, selection, phase, reason = null) {
  return {
    chat_index: state.index,
    chat_total: selection.targets.length,
    phase,
    start_ms: state.startMs,
    oldest_ms: state.oldest,
    from_ms: selection.from_ms,
    percent: datePercent(state.startMs, state.oldest, selection.from_ms, reason),
    reason,
    messages: state.messageIds?.size ?? 0,
  };
}
