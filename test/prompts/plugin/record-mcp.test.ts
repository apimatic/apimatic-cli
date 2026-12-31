import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { PluginRecordMcpPrompts } from '../../../src/prompts/plugin/record-mcp.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { FileName } from '../../../src/types/file/fileName.js';
import { FilePath } from '../../../src/types/file/filePath.js';

describe('PluginRecordMcpPrompts', () => {
  const mcpFile = new FilePath(new DirectoryPath('src', 'plugin-resources', 'mcp'), new FileName('mcp.json'));

  const said = (level: 'error' | 'warn' | 'info', say: (prompts: PluginRecordMcpPrompts) => void) => {
    const printed = sinon.stub(log, level);
    say(new PluginRecordMcpPrompts());
    return stripVTControlCharacters(String(printed.firstCall.args[0]));
  };

  afterEach(() => {
    sinon.restore();
  });

  it('counts the servers it found, one or many, and says in which file', () => {
    expect(said('info', (prompts) => prompts.serversFound(mcpFile, 1))).to.equal(
      `Found 1 MCP server in '${mcpFile}'.`
    );
    sinon.restore();
    expect(said('info', (prompts) => prompts.serversFound(mcpFile, 2))).to.equal(
      `Found 2 MCP servers in '${mcpFile}'.`
    );
  });

  it('lists what is wrong with a file under where the file is', () => {
    const findings = [
      { field: null, problem: 'is not valid JSON' },
      { field: 'mcpServers.acme-docs.type', problem: 'is missing (http, sse or ws)' }
    ];

    expect(said('warn', (prompts) => prompts.fileInvalid(mcpFile, findings))).to.equal(
      `'mcp.json' at '${mcpFile}' cannot be used:\n` +
        `'mcp.json' is not valid JSON.\n` +
        `'mcpServers.acme-docs.type' is missing (http, sse or ws).`
    );
  });

  it('says where the file was looked for', () => {
    expect(said('warn', (prompts) => prompts.fileNotFound(mcpFile))).to.equal(
      `'mcp.json' was not found at '${mcpFile}'`
    );
  });

  it('points at the docs, then at where the file goes', () => {
    const message = said('info', (prompts) => prompts.placeYourFile(mcpFile));

    expect(message).to.match(/^See the docs to prepare your 'mcp.json': https:\/\/\S+\nThen add it to: /);
    expect(message.endsWith(`Then add it to: '${mcpFile}'`)).to.be.true;
  });

  it('says where the servers were written', () => {
    expect(said('info', (prompts) => prompts.serversWritten(mcpFile, 2))).to.equal(`Wrote 2 servers to '${mcpFile}'`);
  });

  it('says a yes given up on is asked again, as nothing was recorded', () => {
    expect(said('info', (prompts) => prompts.mcpDeferred())).to.equal(
      'Continuing without MCP servers. The next run asks again.'
    );
  });

  it('says the servers entered were not written over a file that appeared, and what to do', () => {
    expect(said('error', (prompts) => prompts.fileAppeared(mcpFile))).to.equal(
      `'mcp.json' now exists at '${mcpFile}', so the servers you entered were not written. ` +
        `Run the command again to use it.`
    );
  });
});
