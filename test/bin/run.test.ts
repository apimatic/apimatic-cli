import { spawnSync } from 'node:child_process';
import path from 'path';
import { expect } from 'chai';

// CI has no Node this old, so the version is replaced before the launcher runs.
const AS_NODE_20 = "data:text/javascript,Object.defineProperty(process.versions,'node',{value:'20.18.3'})";

describe('the launcher', () => {
  // Had oclif loaded, its own warning about a Node below 22 would be in the output as well.
  it('stops a Node below the supported range with its error alone, before oclif loads', () => {
    const run = spawnSync(process.execPath, ['--import', AS_NODE_20, path.join('bin', 'run.js'), '--version'], {
      encoding: 'utf8',
      timeout: 30 * 1000
    });

    expect(run.status).to.equal(1);
    expect(run.stderr).to.contain('The APIMatic CLI needs Node').and.contain('this is Node 20.18.3');
    expect(run.stderr).to.not.contain('Node version must be');
    expect(run.stdout).to.equal('');
  });
});
