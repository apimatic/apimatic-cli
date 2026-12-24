import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'path';
import { expect } from 'chai';

// Opt-in: it runs the built CLI (`pnpm build` first).
const enabled = process.env.APIMATIC_E2E === '1';

(enabled ? describe : describe.skip)('closed pipe (end to end)', function () {
  this.timeout(60 * 1000);

  // As in `apimatic --help | head -1`, where a non-zero exit fails any script that runs under `set -o pipefail`.
  it('exits 0 when the reader has closed the pipe before the output is written', async () => {
    const child = spawn(process.execPath, [path.join('bin', 'run.js'), '--help'], {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const stderr: string[] = [];
    child.stderr.on('data', (chunk) => stderr.push(String(chunk)));
    child.stdout.destroy();

    const [code] = await once(child, 'close');

    expect(code, stderr.join('')).to.equal(0);
  });
});
