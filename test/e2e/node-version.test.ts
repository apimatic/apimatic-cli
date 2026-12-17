import { spawnSync } from 'node:child_process';
import path from 'path';
import { expect } from 'chai';

// Opt-in: it runs the built CLI (`pnpm build` first), because @oclif/core warns as it loads, before any hook.
const enabled = process.env.APIMATIC_E2E === '1';

// CI has no Node this old, so the version is replaced before the CLI loads, as the hook's own test replaces it.
const AS_NODE_20 = "data:text/javascript,Object.defineProperty(process.versions,'node',{value:'20.18.3'})";

(enabled ? describe : describe.skip)('node version (end to end)', function () {
  this.timeout(60 * 1000);

  it("stops a Node older than oclif's minimum with the CLI's error alone", () => {
    const run = spawnSync(process.execPath, ['--import', AS_NODE_20, path.join('bin', 'run.js'), '--version'], {
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
      encoding: 'utf8'
    });

    expect(run.status).to.equal(1);
    expect(run.stderr).to.contain('The APIMatic CLI needs Node');
    expect(run.stderr).to.not.contain('Node version must be');
  });
});
