import { expect } from 'chai';
import SdkGenerate from '../../../src/commands/sdk/generate.js';
import { flagParser } from '../flag-parser.js';

const { parse } = flagParser(SdkGenerate);

describe('sdk generate flags', () => {
  it('generates the SDK alone unless --include-tests is passed', async () => {
    const given = (await parse(['--language', 'csharp', '--include-tests'])) as never as {
      flags: Record<string, unknown>;
    };
    const omitted = (await parse(['--language', 'csharp'])) as never as { flags: Record<string, unknown> };

    expect(given.flags['include-tests']).to.be.true;
    expect(omitted.flags['include-tests']).to.be.false;
  });

  // The CLI reference repeats this text word for word.
  it('names the languages with tests in the help of --include-tests', () => {
    expect(SdkGenerate.flags['include-tests'].description).to.equal(
      "Also generate the SDK's tests project. Available for C# only. Without it, tests generated earlier are removed."
    );
  });
});
