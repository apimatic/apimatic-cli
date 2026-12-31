import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { PreparePortalProjectPrompts } from '../../../src/prompts/portal/prepare-project.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { FileName } from '../../../src/types/file/fileName.js';
import { FilePath } from '../../../src/types/file/filePath.js';
import { PortalSourceProblem } from '../../../src/types/portal/portal-source.js';
import { Language } from '../../../src/types/sdk/generate.js';

describe('PreparePortalProjectPrompts', () => {
  afterEach(() => {
    sinon.restore();
  });

  it('says what to turn off in GA4, where, and why', () => {
    const warn = sinon.stub(log, 'warn');

    new PreparePortalProjectPrompts().googleAnalyticsCountsPageChanges();

    expect(stripVTControlCharacters(String(warn.firstCall.args[0]))).to.equal(
      "Google Analytics is set, so the portal sends its own page views. In GA4, turn off the stream's " +
        '"Page changes based on browser history events" (Admin → Data streams → your stream → Enhanced ' +
        'measurement → Page views → advanced settings), or every page change counts twice. ' +
        'See the analytics page on https://docs.apimatic.io/v4/.'
    );
  });

  // The plugin belongs to the API, not to the portal, so no message calls it the portal's.
  describe('MCP servers', () => {
    const mcpFile = new FilePath(new DirectoryPath('src', 'plugin-resources', 'mcp'), new FileName('mcp.json'));
    const said = (level: 'error' | 'warn' | 'info', say: (prompts: PreparePortalProjectPrompts) => void) => {
      const printed = sinon.stub(log, level);
      say(new PreparePortalProjectPrompts());
      return stripVTControlCharacters(String(printed.firstCall.args[0]));
    };

    it('says how many servers it found, in which file, and what they are for', () => {
      expect(said('info', (prompts) => prompts.mcpServersFound(mcpFile, 2))).to.equal(
        `Found 2 MCP servers in '${mcpFile}' for the context plugin.`
      );
    });

    it('says what is wrong with a missing file, then each way out and how to take it', () => {
      expect(said('error', (prompts) => prompts.mcpFileMissing(mcpFile))).to.equal(
        `MCP servers are turned on in 'apimatic.json', but 'mcp.json' was not found at '${mcpFile}'. ` +
          `To include your MCP servers, add the file there. ` +
          `To leave them out, set 'plugin.resources.mcp.enabled' to false in 'apimatic.json'.`
      );
    });

    it('says which engine left the servers out of the plugin, and what a self-hosted user does about it', () => {
      expect(said('warn', (prompts) => prompts.mcpNotInPlugin())).to.equal(
        `The generated plugin does not include your MCP servers. ` +
          `The APIMatic engine that generated it does not support MCP servers yet. ` +
          `If you run a self-hosted engine, update it to the latest version and run this command again. ` +
          `Your 'mcp.json' and settings were not changed.`
      );
    });

    it('warns of a written-out secret in the words the plugin command uses', () => {
      expect(said('warn', (prompts) => prompts.literalSecrets(['mcpServers.acme-docs.url']))).to.equal(
        `Your 'mcp.json' has what looks like a password or key written in plain text. ` +
          `Anyone who gets the plugin can read it.\n` +
          `Use an environment variable instead: a named value that is kept on a computer and not in the file. ` +
          `Write its name in the file, such as '\${API_KEY}', where the password or key was. ` +
          `Each person who installs the plugin sets 'API_KEY' to their own key on their computer, ` +
          `and their AI assistant fills it in when it connects. ` +
          `To set one, define it in the terminal or in the system's environment settings before starting the AI assistant. ` +
          `Tell your users which variables to set.\n` +
          `Replace each value below:\n` +
          `'mcpServers.acme-docs.url'`
      );
    });
  });

  // A run delivers everything or nothing, so a gap is the server's to fix.
  it('names what the artifacts left out, and says to try again', () => {
    const error = sinon.stub(log, 'error');

    new PreparePortalProjectPrompts().artifactsIncomplete({ sdks: [Language.TYPESCRIPT], sdkDocs: [], plugin: true });

    expect(stripVTControlCharacters(String(error.firstCall.args[0]))).to.equal(
      "The portal artifacts did not include the SDK for 'typescript' and the context plugin, which the portal's " +
        "pages need. Try again, and if it keeps happening, reach out to our team at 'support@apimatic.io'."
    );
  });

  // Only the docs were missing, so the message must not send the reader looking for the SDK.
  it('names missing SDK docs as the docs', () => {
    const error = sinon.stub(log, 'error');

    new PreparePortalProjectPrompts().artifactsIncomplete({ sdks: [], sdkDocs: [Language.PYTHON], plugin: false });

    expect(stripVTControlCharacters(String(error.firstCall.args[0]))).to.contain(
      "did not include the SDK docs for 'python', which"
    );
  });

  it('names the source directory it could not zip, and why', () => {
    const error = sinon.stub(log, 'error');

    new PreparePortalProjectPrompts().sourceNotZipped(
      { kind: 'zipFailed', reason: 'EBUSY: resource busy or locked' },
      new DirectoryPath('project').join('src')
    );

    expect(stripVTControlCharacters(String(error.firstCall.args[0]))).to.contain(
      "src' could not be zipped for upload: EBUSY: resource busy or locked"
    );
  });

  describe('a source the build refuses', () => {
    const source = new DirectoryPath('project').join('src');
    const example =
      'Run apimatic quickstart in an empty directory with a sample spec to see an example of a valid portal.';
    let message: sinon.SinonStub;

    const printed = () => message.getCalls().map((call) => stripVTControlCharacters(String(call.args[0])));

    beforeEach(() => {
      sinon.stub(log, 'error');
      message = sinon.stub(log, 'message');
    });

    const describingNoPortal: [string, PortalSourceProblem][] = [
      ['no apimatic.json', { kind: 'missingConfig' }],
      [
        'an apimatic.json with no portal block',
        { kind: 'invalidConfig', errors: ["'portal' is required."], missingPortal: true }
      ]
    ];

    describingNoPortal.forEach(([what, problem]) => {
      it(`points at quickstart's sample portal for ${what}`, () => {
        new PreparePortalProjectPrompts().sourceProblem(problem, source);

        expect(printed()).to.include(example);
      });
    });

    it('does not point at quickstart for a portal block that is there but invalid', () => {
      new PreparePortalProjectPrompts().sourceProblem(
        { kind: 'invalidConfig', errors: ["'portal.site' must be an object."], missingPortal: false },
        source
      );

      expect(printed().join('\n')).to.not.contain('quickstart');
    });
  });
});
