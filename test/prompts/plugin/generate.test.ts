import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { ServiceError } from '../../../src/infrastructure/service-error.js';
import { PluginGeneratePrompts } from '../../../src/prompts/plugin/generate.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { FileName } from '../../../src/types/file/fileName.js';
import { FilePath } from '../../../src/types/file/filePath.js';
import { PluginConfig } from '../../../src/types/plugin-config-context.js';
import { PluginGenerationProblem } from '../../../src/types/plugin/generation-problem.js';

describe('PluginGeneratePrompts', () => {
  const identity = { pluginId: 'acme-payments', pluginName: 'Acme Payments' };
  const sourceDirectory = new DirectoryPath('src');

  afterEach(() => {
    sinon.restore();
  });

  // Each message names only what `apimatic.json` still lacks, so the reader fixes the right thing.
  describe('setupNeedsTerminal', () => {
    const printed = (config: PluginConfig) => {
      const error = sinon.stub(log, 'error');
      new PluginGeneratePrompts().setupNeedsTerminal(sourceDirectory, config);
      return stripVTControlCharacters(String(error.firstCall.args[0]));
    };

    it('asks for the name and the languages of a project that records neither', () => {
      expect(printed(PluginConfig.empty)).to.contain(
        "A project's first plugin asks for its name and languages, and there is no terminal to ask in."
      );
    });

    it('asks for the name alone when the languages are recorded', () => {
      const message = printed(PluginConfig.create({ languages: { csharp: {} } }));

      expect(message).to.contain("A project's first plugin asks for its name, and there is no terminal to ask in.");
      expect(message).to.contain('later runs read it from');
    });

    it('shows how to record a language when only the languages are missing', () => {
      const message = printed(PluginConfig.create({ ...identity, languages: {} }));

      expect(message).to.contain('names no language the plugin can carry, and there is no terminal to ask which.');
      expect(message).to.contain('"languages": { "typescript": {} }');
    });
  });

  describe('MCP servers', () => {
    const mcpFile = new FilePath(new DirectoryPath('src', 'plugin-resources', 'mcp'), new FileName('mcp.json'));
    const said = (level: 'error' | 'warn' | 'info', say: (prompts: PluginGeneratePrompts) => void) => {
      const printed = sinon.stub(log, level);
      say(new PluginGeneratePrompts());
      return printed.called ? stripVTControlCharacters(String(printed.firstCall.args[0])) : undefined;
    };

    it('says what is wrong with a missing file, then each way out and how to take it', () => {
      expect(said('error', (prompts) => prompts.mcpFileMissing(mcpFile))).to.equal(
        `MCP servers are turned on in 'apimatic.json', but 'mcp.json' was not found at '${mcpFile}'. ` +
          `To include your MCP servers, add the file there. ` +
          `To leave them out, set 'plugin.resources.mcp.enabled' to false in 'apimatic.json'.`
      );
    });

    it('lists what is wrong with the file as the service would, one line each', () => {
      const findings = [
        {
          field: 'mcpServers.acme-docs.url',
          problem: 'must start with https://, or with an environment variable such as ${MCP_URL}'
        },
        { field: 'mcpServers.acme-docs.description', problem: 'must be one line' }
      ];

      expect(said('error', (prompts) => prompts.mcpFileInvalid(mcpFile, findings))).to.equal(
        `'mcp.json' at '${mcpFile}' cannot be used:\n` +
          `'mcpServers.acme-docs.url' must start with https://, or with an environment variable such as \${MCP_URL}.\n` +
          `'mcpServers.acme-docs.description' must be one line.`
      );
    });

    it('says how to include a file the plugin leaves out', () => {
      expect(said('info', (prompts) => prompts.mcpIgnored(mcpFile))).to.equal(
        `'mcp.json' at '${mcpFile}' is not included in the plugin. ` +
          `Set 'plugin.resources.mcp.enabled' to true in 'apimatic.json' to include it.`
      );
    });

    // The file name alone does not say which 'mcp.json' was read, so the whole path is given.
    it('names the servers the plugin includes, one or many, and the file they came from', () => {
      expect(said('info', (prompts) => prompts.mcpServersIncluded(mcpFile, ['acme-docs']))).to.equal(
        `The plugin includes the MCP server 'acme-docs' from '${mcpFile}'.`
      );
      sinon.restore();
      expect(
        said('info', (prompts) => prompts.mcpServersIncluded(mcpFile, ['acme-docs', 'acme-api', 'acme-live']))
      ).to.equal(`The plugin includes the MCP servers 'acme-docs', 'acme-api' and 'acme-live' from '${mcpFile}'.`);
    });

    it('says in plain words what a written-out secret means, and names each setting that holds one', () => {
      expect(
        said('warn', (prompts) => prompts.literalSecrets(['mcpServers.acme-docs.headers.Authorization']))
      ).to.equal(
        `Your 'mcp.json' has what looks like a password or key written in plain text. ` +
          `Anyone who gets the plugin can read it.\n` +
          `Use an environment variable instead: a named value that is kept on a computer and not in the file. ` +
          `Write its name in the file, such as '\${API_KEY}', where the password or key was. ` +
          `Each person who installs the plugin sets 'API_KEY' to their own key on their computer, ` +
          `and their AI assistant fills it in when it connects. ` +
          `To set one, define it in the terminal or in the system's environment settings before starting the AI assistant. ` +
          `Tell your users which variables to set.\n` +
          `Replace each value below:\n` +
          `'mcpServers.acme-docs.headers.Authorization'`
      );
      sinon.restore();
      expect(said('warn', (prompts) => prompts.literalSecrets([]))).to.be.undefined;
    });

    it('confirms the MCP answer alone when the identity is not complete', () => {
      const note = sinon.stub(process.stdout, 'write');
      new PluginGeneratePrompts().configurationRecorded(undefined, 'off');
      const printed = stripVTControlCharacters(note.getCalls().map((call) => String(call.args[0])).join(''));
      note.restore();

      expect(printed).to.contain("MCP: 'off' (set 'plugin.resources.mcp.enabled' to true to add servers)");
      expect(printed).to.contain("Configuration saved to: 'apimatic.json'");
      expect(printed).to.not.contain('Plugin ID');
    });

    it('says which engine left the servers out, and what a self-hosted user does about it', () => {
      expect(said('warn', (prompts) => prompts.mcpNotInPlugin())).to.equal(
        `The generated plugin does not include your MCP servers. ` +
          `The APIMatic engine that generated it does not support MCP servers yet. ` +
          `If you run a self-hosted engine, update it to the latest version and run this command again. ` +
          `Your 'mcp.json' and settings were not changed.`
      );
    });
  });

  describe('pluginNotGenerated', () => {
    const printed = (problem: PluginGenerationProblem) => {
      const error = sinon.stub(log, 'error');
      new PluginGeneratePrompts().pluginNotGenerated(problem, sourceDirectory);
      return stripVTControlCharacters(String(error.firstCall.args[0]));
    };

    it('says what a bad response says, then why the plugin could not be unzipped', () => {
      expect(printed({ kind: 'unzipFailed', reason: 'EPERM: operation not permitted' })).to.equal(
        `${stripVTControlCharacters(ServiceError.InvalidResponse.errorMessage)}\nEPERM: operation not permitted`
      );
    });

    it('names the source directory it could not zip, and why', () => {
      expect(printed({ kind: 'zipFailed', reason: 'EACCES: permission denied' })).to.equal(
        `'${sourceDirectory}' could not be zipped for upload: EACCES: permission denied`
      );
    });

    it('passes the service message through as it was assembled', () => {
      const error = ServiceError.badRequest('One or more validation errors occurred.\n- a');

      expect(printed({ kind: 'generationFailed', error })).to.equal('One or more validation errors occurred.\n- a');
    });
  });
});
