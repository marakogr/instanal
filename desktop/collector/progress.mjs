// Wake on a newly accepted history page, rather than sleeping after every key.
export class HistoryProgress {
  version = 0;
  listeners = new Set();

  notify() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  waitSince(version, { signal, minDelayMs = 250, timeoutMs = 2000 } = {}) {
    if (signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const started = Date.now();
      let readyTimer;
      let timeout;
      const finish = () => {
        clearTimeout(readyTimer);
        clearTimeout(timeout);
        this.listeners.delete(onProgress);
        signal?.removeEventListener('abort', finish);
        resolve();
      };
      const onProgress = () => {
        if (this.version <= version || readyTimer !== undefined) return;
        readyTimer = setTimeout(finish, Math.max(0, minDelayMs - (Date.now() - started)));
      };
      this.listeners.add(onProgress);
      signal?.addEventListener('abort', finish, { once: true });
      timeout = setTimeout(finish, timeoutMs);
      onProgress(); // Also handles a response arriving before waitSince().
    });
  }
}
