import { Writable } from 'node:stream';
import { sleep } from '../timer-extensions.js';

/** One chunk at a time, so a client that buffers is told apart from one that streams; the body ends early once nobody reads it. */
export async function writePaced(
  body: Writable,
  chunks: readonly string[],
  delayMs: number,
  stopping: AbortSignal
): Promise<void> {
  const left = new AbortController();
  body.once('close', () => left.abort());
  const ended = AbortSignal.any([stopping, left.signal]);
  for (const [index, chunk] of chunks.entries()) {
    if (index > 0) {
      await sleep(delayMs, ended);
    }
    if (ended.aborted) {
      break;
    }
    body.write(chunk);
  }
  body.end();
}
