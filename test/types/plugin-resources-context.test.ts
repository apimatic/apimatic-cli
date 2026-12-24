import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import { DirectoryPath } from '../../src/types/file/directoryPath';
import { McpRead } from '../../src/types/plugin/mcp-read';
import { McpServersFile } from '../../src/types/plugin/mcp-servers-file';
import { PluginResourcesContext } from '../../src/types/plugin-resources-context';

describe('PluginResourcesContext', () => {
  let root: string;
  let context: PluginResourcesContext;

  const SERVERS = {
    mcpServers: {
      'acme-docs': { type: 'http', url: 'https://docs.acme.com/mcp', kind: ['docs'], description: 'Guides.' }
    }
  };

  const mcpPath = () => path.join(root, 'src', 'plugin-resources', 'mcp', 'mcp.json');
  const withFile = (text: string) => {
    fs.mkdirSync(path.dirname(mcpPath()), { recursive: true });
    fs.writeFileSync(mcpPath(), text);
  };

  /** What a read came to, flattened so a test can assert on it. */
  const described = (read: McpRead) =>
    read.match({
      missing: (file) => ({ outcome: 'missing', path: file.toString() }),
      invalid: (file, findings) => ({ outcome: 'invalid', path: file.toString(), findings }),
      valid: (file, servers) => ({ outcome: 'valid', path: file.toString(), count: servers.count() })
    });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-resources-context-'));
    fs.mkdirSync(path.join(root, 'src'));
    context = new PluginResourcesContext(new DirectoryPath(path.join(root, 'src')));
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  describe('readMcp', () => {
    it('is missing when there is no file, and says where one would go', async () => {
      expect(described(await context.readMcp())).to.deep.equal({ outcome: 'missing', path: mcpPath() });
    });

    it('is valid with the servers the file holds', async () => {
      withFile(JSON.stringify(SERVERS));

      expect(described(await context.readMcp())).to.deep.equal({ outcome: 'valid', path: mcpPath(), count: 1 });
    });

    it('is invalid with what is wrong with the file', async () => {
      withFile('{ not json');

      expect(described(await context.readMcp())).to.deep.equal({
        outcome: 'invalid',
        path: mcpPath(),
        findings: [{ field: null, problem: 'is not valid JSON' }]
      });
    });

    // The service looks the file up under one spelling, so one Windows or macOS would open is still not found.
    it('is invalid when a folder is spelt in another case, saying what to rename', async () => {
      const spelt = path.join(root, 'src', 'Plugin-Resources', 'MCP', 'mcp.json');
      fs.mkdirSync(path.dirname(spelt), { recursive: true });
      fs.writeFileSync(spelt, JSON.stringify(SERVERS));

      expect(described(await context.readMcp())).to.deep.equal({
        outcome: 'invalid',
        path: spelt,
        findings: [
          {
            field: null,
            problem:
              "is at 'Plugin-Resources/MCP/mcp.json'; rename it to 'plugin-resources/mcp/mcp.json', in lower case"
          }
        ]
      });
    });

    it('is invalid, not a crash, when the path cannot be read as a file', async () => {
      fs.mkdirSync(mcpPath(), { recursive: true });

      const read = described(await context.readMcp());

      expect(read.outcome).to.not.equal('valid');
    });
  });

  describe('writeMcpIfAbsent', () => {
    const file = McpServersFile.parse(JSON.stringify(SERVERS))._unsafeUnwrap();

    it('creates the folders and writes the file, answering with where', async () => {
      const written = (await context.writeMcpIfAbsent(file))._unsafeUnwrap();

      expect(written.toString()).to.equal(mcpPath());
      expect(JSON.parse(fs.readFileSync(mcpPath(), 'utf-8'))).to.deep.equal(SERVERS);
    });

    it('never writes over a file that is there, whatever it holds', async () => {
      withFile('mine');

      expect((await context.writeMcpIfAbsent(file))._unsafeUnwrapErr()).to.equal('exists');
      expect(fs.readFileSync(mcpPath(), 'utf-8')).to.equal('mine');
    });

    it('reports a file it could not write rather than throwing', async () => {
      fs.writeFileSync(path.join(root, 'src', 'plugin-resources'), 'a file where the folder goes');

      expect((await context.writeMcpIfAbsent(file))._unsafeUnwrapErr()).to.equal('unwritable');
    });
  });
});
