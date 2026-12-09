import { expect } from 'chai';
import SdkPublish from '../../../src/commands/sdk/publish.js';
import { Stability } from '../../../src/types/sdk/generate.js';
import { flagParser } from '../flag-parser.js';

const { parse, rejects } = flagParser(SdkPublish);

// Recording a publish is bookkeeping, not a decision, so the flag that asked is gone. A run that
// still passes it is told it is unknown rather than having it quietly ignored — this pins that it
// is really gone, not merely undocumented.
describe('sdk publish flags', () => {
  it('no longer accepts --update-plugin-config', async () => {
    expect((await rejects(['--update-plugin-config'])).message).to.contain('update-plugin-config');
  });

  // v3 is retired and v4 is the only generator, so there is nothing to choose; a caller that still
  // names one is told the flag is unknown rather than generating something else quietly.
  it('no longer accepts --codegen-version', async () => {
    expect((await rejects(['--codegen-version', 'v4'])).message).to.contain('codegen-version');
    expect((await rejects(['--codegen-version', 'v3'])).message).to.contain('codegen-version');
  });

  it('still chooses a stability level, which outlived the generator version', async () => {
    const { flags, metadata } = (await parse(['--stability', 'beta'])) as never as {
      flags: Record<string, unknown>;
      metadata: { flags: Record<string, { setFromDefault?: boolean } | undefined> };
    };

    expect(flags.stability).to.equal(Stability.BETA);
    expect(metadata.flags.stability?.setFromDefault).to.not.equal(true);
  });

  // What a language offers is per language, so the flag carries no default of its own: absent
  // means unchosen, and the run resolves it against that language's own levels.
  it('leaves stability unset when it was not asked for', async () => {
    const { flags } = (await parse([])) as never as { flags: Record<string, unknown> };

    expect(flags.stability).to.be.undefined;
  });

  it('keeps a stability the caller did ask for', async () => {
    const { flags } = (await parse(['--stability', 'beta'])) as never as { flags: Record<string, unknown> };

    expect(flags.stability).to.equal(Stability.BETA);
  });

  it('generates the SDK alone unless --include-tests is passed', async () => {
    const given = (await parse(['--include-tests'])) as never as { flags: Record<string, unknown> };
    const omitted = (await parse([])) as never as { flags: Record<string, unknown> };

    expect(given.flags['include-tests']).to.be.true;
    expect(omitted.flags['include-tests']).to.be.false;
  });

  it('runs --include-tests alone with flags, not guided', () => {
    expect(SdkPublish.isGuided(['--include-tests'])).to.be.false;
  });

  it('accepts --git-init for guided mode, off unless passed', async () => {
    const given = (await parse(['--git-init'])) as never as { flags: Record<string, unknown> };
    const omitted = (await parse([])) as never as { flags: Record<string, unknown> };

    expect(given.flags['git-init']).to.be.true;
    expect(omitted.flags['git-init']).to.be.false;
  });

  it('runs guided with no flags or --git-init alone, and with flags otherwise', () => {
    expect(SdkPublish.isGuided([])).to.be.true;
    expect(SdkPublish.isGuided(['--git-init'])).to.be.true;
    expect(SdkPublish.isGuided(['--git-init', '--dry-run'])).to.be.false;
    expect(SdkPublish.isGuided(['--language', 'python'])).to.be.false;
  });

  it('still parses the flags a publish is actually made of', async () => {
    const { flags } = (await parse([
      '--profile-id',
      'a1b2c3d4e5f6a1b2c3d4e5f6',
      '--language',
      'typescript',
      '--version',
      '1.0.0',
      '--publish-type',
      'package'
    ])) as never as { flags: Record<string, unknown> };

    expect(flags.language).to.equal('typescript');
    expect(flags.version).to.equal('1.0.0');
  });
});
