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

    it('says which switch a missing file is wanted by, and both ways out', () => {
      expect(said('error', (prompts) => prompts.mcpFileMissing(mcpFile))).to.equal(
        `'apimatic.json' turns MCP servers on, but 'mcp.json' was not found at '${mcpFile}'. ` +
          `Add the file, or set 'plugin.resources.mcp.enabled' to false.`
      );
    });

    it('lists what is wrong with the file as the service would, one line each', () => {
      const findings = [
        {
          field: 'mcpServers.acme-docs.url',
          problem: 'must start with https://, or with an environment variable such as ${MCP_URL}'
        },
        { field: 'mcpServers.acme-docs.kind', problem: 'repeats "api"' }
      ];

      expect(said('error', (prompts) => prompts.mcpFileInvalid(mcpFile, findings))).to.equal(
        `'mcp.json' at '${mcpFile}' cannot be used:\n` +
          `'mcpServers.acme-docs.url' must start with https://, or with an environment variable such as \${MCP_URL}.\n` +
          `'mcpServers.acme-docs.kind' repeats "api".`
      );
    });

    it('says how to include a file the plugin leaves out', () => {
      expect(said('info', (prompts) => prompts.mcpIgnored(mcpFile))).to.equal(
        `'mcp.json' at '${mcpFile}' is not included in the plugin. ` +
          `Set 'plugin.resources.mcp.enabled' to true in 'apimatic.json' to include it.`
      );
    });

    it('counts the servers the plugin includes', () => {
      expect(said('info', (prompts) => prompts.mcpServersIncluded(1))).to.equal(
        "The plugin includes 1 MCP server from 'mcp.json'."
      );
      sinon.restore();
      expect(said('info', (prompts) => prompts.mcpServersIncluded(3))).to.equal(
        "The plugin includes 3 MCP servers from 'mcp.json'."
      );
    });

    it('names each header that holds a literal value, and says nothing when none does', () => {
      expect(
        said('warn', (prompts) => prompts.literalSecrets(['mcpServers.acme-docs.headers.Authorization']))
      ).to.equal(
        `These settings hold a literal value, which is published with the plugin. ` +
          `Use an environment variable such as '\${API_KEY}' to keep a secret out of it:\n'mcpServers.acme-docs.headers.Authorization'`
      );
      sinon.restore();
      expect(said('warn', (prompts) => prompts.literalSecrets([]))).to.be.undefined;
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
