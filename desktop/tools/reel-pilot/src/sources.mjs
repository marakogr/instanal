import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';

export function codeFromUrl(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    const index = parts.findIndex((part) => part === 'reel' || part === 'reels' || part === 'p');
    return index >= 0 ? parts[index + 1] ?? null : null;
  } catch {
    return null;
  }
}

/**
 * Reads reel links from the app database in read-only mode.
 *
 * Only reel URLs and timestamps are selected: captions are fetched later from
 * the public page. No message text, name or identifier is returned or logged.
 */
export function reelsFromDb({ dbPath, sender, limit, conversationId }) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = conversationId
      ? db
          .prepare('SELECT payload FROM messages WHERE conversation_id = ? ORDER BY timestamp_ms DESC')
          .all(conversationId)
      : db.prepare('SELECT payload FROM messages ORDER BY timestamp_ms DESC').all();
    const out = [];
    const codes = new Set();
    for (const row of rows) {
      let message;
      try {
        message = JSON.parse(row.payload);
      } catch {
        continue;
      }
      if (message.kind !== 'reel' || !message.shared_url) continue;
      if (sender && message.sender_name !== sender) continue;
      const code = codeFromUrl(message.shared_url);
      if (!code || codes.has(code)) continue;
      codes.add(code);
      out.push({ code, url: `https://www.instagram.com/reel/${code}/`, timestampMs: message.timestamp_ms });
      if (out.length >= limit) break;
    }
    return out;
  } finally {
    db.close();
  }
}

export async function reelsFromFile(path) {
  const text = await readFile(path, 'utf8');
  const items = text
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      if (item.startsWith('http')) return item;
      return `https://www.instagram.com/reel/${item}/`;
    });
  const codes = new Set();
  return items
    .map((url) => ({ url, code: codeFromUrl(url) }))
    .filter((item) => item.code && !codes.has(item.code) && codes.add(item.code));
}
