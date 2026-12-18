import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
export const WORKER = join(HERE, '..', 'asr', 'asr_worker.py');

/**
 * Runs the local Whisper sidecar. Speech never leaves the machine: ASR is
 * local by design, only the resulting transcript goes to the classifier.
 */
/**
 * A broken console encoding shows up as replacement characters. Refusing here
 * keeps unreadable text out of the classifier and the database.
 */
export function ensureReadable(parsed) {
  if (!parsed || typeof parsed.transcript !== 'string') {
    throw new Error('asr returned no transcript');
  }
  if (parsed.transcript.includes('\uFFFD')) {
    throw new Error('asr transcript is not valid UTF-8');
  }
  return parsed;
}

export function transcribe(wavPath, { model = 'small', threads = 8, python, timeout = 600_000 } = {}) {
  const bin = python || process.env.PYTHON || 'python';
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-X', 'utf8', WORKER, wavPath, model, String(threads)], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('asr timeout'));
    }, timeout);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      out += chunk;
    });
    child.stderr.on('data', (chunk) => {
      err += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`asr failed (${code}): ${err.trim().slice(0, 400)}`));
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(out);
      } catch {
        reject(new Error('asr returned malformed JSON'));
        return;
      }
      try {
        resolve(ensureReadable(parsed));
      } catch (error) {
        reject(error);
      }
    });
  });
}
