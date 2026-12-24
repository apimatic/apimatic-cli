import { Buffer } from 'node:buffer';
import { IncomingMessage } from 'node:http';
import { err, ok, Result } from 'neverthrow';
import { declaredTooLong, MAX_BODY_BYTES, undeclaredTooLong } from '../../types/mock/routing/body-limit.js';

/** A body too long is still received to its end before the refusal: an answer sent mid-upload resets the connection, and most clients never see it. */
export function readBody(request: IncomingMessage): Promise<Result<Buffer, string>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;
    let refusal = declaredTooLong(request.headers['content-length']);
    request.on('data', (chunk: Buffer) => {
      length += chunk.length;
      if (refusal === undefined && length <= MAX_BODY_BYTES) {
        chunks.push(chunk);
      } else {
        refusal ??= undeclaredTooLong();
        chunks.length = 0;
      }
    });
    request.on('end', () => resolve(refusal === undefined ? ok(Buffer.concat(chunks)) : err(refusal)));
    request.on('error', reject);
    request.on('close', () => reject(new Error('The client left before its request was complete.')));
  });
}
