import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Append-only JSONL store: one line per attempt, keyed by reel code.
 *
 * Only reels that finished successfully block a retry. Failed attempts stay in
 * the file for diagnostics but do not hide the reel from the next run.
 */
export class ReelStore {
  constructor(path) {
    this.path = path;
    this.ok = new Set();
  }

  static async open(path) {
    const store = new ReelStore(path);
    await mkdir(dirname(path), { recursive: true });
    try {
      const text = await readFile(path, 'utf8');
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          if (row.code && row.status === 'ok') store.ok.add(row.code);
        } catch {
          // a broken line must not stop the batch
        }
      }
    } catch {
      // first run: nothing to load
    }
    return store;
  }

  has(code) {
    return this.ok.has(code);
  }

  async add(record) {
    if (record.status === 'ok' && this.ok.has(record.code)) return false;
    await appendFile(this.path, `${JSON.stringify(record)}\n`, 'utf8');
    if (record.status === 'ok') this.ok.add(record.code);
    return true;
  }
}

export async function readRecords(path) {
  const text = await readFile(path, 'utf8');
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}
