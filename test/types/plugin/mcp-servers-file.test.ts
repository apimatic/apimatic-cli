import { expect } from 'chai';
import { McpFinding, McpServer, McpServersFile } from '../../../src/types/plugin/mcp-servers-file';

describe('McpServersFile', () => {
  const DOCS = {
    type: 'http',
    url: 'https://docs.acme.com/mcp',
    kind: ['docs'],
    description: 'Search the Acme guides.'
  };

  const parsed = (root: object): McpServersFile => McpServersFile.parse(JSON.stringify(root))._unsafeUnwrap();
  const refused = (text: string): McpFinding[] => McpServersFile.parse(text)._unsafeUnwrapErr();
  const findingsFor = (servers: object): McpFinding[] => refused(JSON.stringify({ mcpServers: servers }));
  const problemOf = (server: object): McpFinding => {
    const findings = findingsFor({ 'acme-docs': server });
    expect(findings).to.have.length(1);
    return findings[0];
  };

  describe('the file', () => {
    it('refuses text that is not JSON, and JSON that is not an object', () => {
      expect(refused('{ not json')).to.deep.equal([{ field: null, problem: 'is not valid JSON' }]);
      expect(refused('[]')).to.deep.equal([{ field: null, problem: 'is not a JSON object' }]);
    });

    it('reads past the byte-order mark an editor left at the front', () => {
      const text = String.fromCodePoint(0xfeff) + JSON.stringify({ mcpServers: { 'acme-docs': DOCS } });

      expect(McpServersFile.parse(text).isOk()).to.be.true;
    });

    [{}, { mcpServers: {} }, { mcpServers: [] }, { mcpServers: 'acme-docs' }].forEach((root) => {
      it(`refuses ${JSON.stringify(root)}, which names no server`, () => {
        expect(refused(JSON.stringify(root))).to.deep.equal([{ field: 'mcpServers', problem: 'is missing or empty' }]);
      });
    });

    it('counts the servers of a file it accepts', () => {
      expect(parsed({ mcpServers: { 'acme-docs': DOCS, 'acme-api': { ...DOCS, kind: 'api' } } }).count()).to.equal(2);
    });

    it('names a server that is not an object', () => {
      expect(findingsFor({ 'acme-docs': 'https://docs.acme.com/mcp' })).to.deep.equal([
        { field: 'mcpServers.acme-docs', problem: 'is not a JSON object' }
      ]);
    });
  });

  describe('a server name', () => {
    ['acme_docs', 'AcmeDocs', 'acme docs', 'acme--docs', '-acme', ''].forEach((name) => {
      it(`refuses '${name}' by the rule a plugin ID follows`, () => {
        const findings = findingsFor({ [name]: DOCS });

        expect(findings).to.have.length(1);
        expect(findings[0].field).to.equal(`mcpServers.${name}`);
        expect(findings[0].problem).to.contain('single dashes');
      });
    });

    it('accepts lower-case words joined by single dashes', () => {
      expect(McpServersFile.nameProblem('acme-docs-2')).to.be.undefined;
    });
  });

  describe('type', () => {
    ['http', 'sse'].forEach((type) => {
      it(`accepts ${type}`, () => {
        expect(McpServersFile.parse(JSON.stringify({ mcpServers: { 'acme-docs': { ...DOCS, type } } })).isOk()).to.be
          .true;
      });
    });

    it('says which types there are when it is missing', () => {
      expect(problemOf({ ...DOCS, type: undefined })).to.deep.equal({
        field: 'mcpServers.acme-docs.type',
        problem: 'is missing (http, sse or ws)'
      });
    });

    it('refuses stdio, naming it', () => {
      const finding = problemOf({ ...DOCS, type: 'stdio' });

      expect(finding.field).to.equal('mcpServers.acme-docs.type');
      expect(finding.problem).to.equal('is "stdio", which is not one of http, sse or ws');
    });
  });

  describe('url', () => {
    it('must start with https:// when it starts with literal text', () => {
      expect(problemOf({ ...DOCS, url: 'http://docs.acme.com/mcp' })).to.deep.equal({
        field: 'mcpServers.acme-docs.url',
        problem: 'must start with https://, or with an environment variable such as ${MCP_URL}'
      });
    });

    it('is held to wss:// for a ws server, and to nothing else', () => {
      expect(McpServersFile.urlProblem('wss://live.acme.com/mcp', 'ws')).to.be.undefined;
      expect(McpServersFile.urlProblem('https://live.acme.com/mcp', 'ws')).to.equal(
        'must start with wss://, or with an environment variable such as ${MCP_URL}'
      );
      expect(McpServersFile.urlProblem('wss://live.acme.com/mcp', 'http')).to.equal(
        'must start with https://, or with an environment variable such as ${MCP_URL}'
      );
    });

    // The scheme may be inside the variable, so there is nothing to hold the text to.
    it('skips the scheme check when it starts with a variable', () => {
      expect(McpServersFile.urlProblem('${ACME_MCP_URL}/mcp', 'http')).to.be.undefined;
      expect(McpServersFile.urlProblem('${ACME_MCP_URL}', 'ws')).to.be.undefined;
    });

    it('takes a variable anywhere after the scheme', () => {
      expect(McpServersFile.urlProblem('https://${ACME_HOST}/mcp?key=${ACME_KEY}', 'http')).to.be.undefined;
    });

    it('does not read a variable further in as the start', () => {
      expect(McpServersFile.urlProblem('http://${ACME_HOST}/mcp', 'http')).to.equal(
        'must start with https://, or with an environment variable such as ${MCP_URL}'
      );
    });

    // The service reads the start of the URL exactly, so a looser check here would only fail later.
    it('reads the scheme exactly as the service does: lower-case, at the very start', () => {
      expect(McpServersFile.urlProblem('HTTPS://docs.acme.com/mcp', 'http')).to.equal(
        'must start with https://, or with an environment variable such as ${MCP_URL}'
      );
      expect(McpServersFile.urlProblem(' https://docs.acme.com/mcp', 'http')).to.equal(
        'must start with https://, or with an environment variable such as ${MCP_URL}'
      );
      expect(McpServersFile.urlProblem(' ${ACME_MCP_URL}', 'http')).to.equal(
        'must start with https://, or with an environment variable such as ${MCP_URL}'
      );
    });

    it('takes the opening of a variable as the service does, closed or not', () => {
      expect(McpServersFile.urlProblem('${ACME_MCP_URL', 'http')).to.be.undefined;
    });

    it('is asked nothing more than to be there while the type is one it does not know', () => {
      expect(McpServersFile.urlProblem('wss://live.acme.com/mcp', 'websocket')).to.be.undefined;
      expect(McpServersFile.urlProblem('', 'websocket')).to.equal('is missing');
    });

    it('is not held to a scheme while the type is one it does not know', () => {
      expect(problemOf({ ...DOCS, type: 'websocket', url: 'wss://live.acme.com/mcp' }).field).to.equal(
        'mcpServers.acme-docs.type'
      );
    });

    it('is still missing under a type it does not know', () => {
      const findings = findingsFor({ 'acme-docs': { ...DOCS, type: 'websocket', url: '' } });

      expect(findings.map((finding) => finding.field)).to.deep.equal([
        'mcpServers.acme-docs.type',
        'mcpServers.acme-docs.url'
      ]);
    });

    [undefined, '', '   ', 7].forEach((url) => {
      it(`is missing when it is ${JSON.stringify(url)}`, () => {
        expect(McpServersFile.urlProblem(url, 'http')).to.equal('is missing');
      });
    });
  });

  describe('kind', () => {
    it('reads a bare string as a list of one', () => {
      expect(McpServersFile.parse(JSON.stringify({ mcpServers: { 'acme-docs': { ...DOCS, kind: 'docs' } } })).isOk()).to
        .be.true;
    });

    it('accepts several kinds', () => {
      expect(parsed({ mcpServers: { 'acme-docs': { ...DOCS, kind: ['docs', 'api', 'other'] } } }).count()).to.equal(1);
    });

    it('names a value it does not know, and the ones it does', () => {
      expect(problemOf({ ...DOCS, kind: ['docs', 'reference'] })).to.deep.equal({
        field: 'mcpServers.acme-docs.kind',
        problem: 'has an unknown value "reference" (docs, api or other)'
      });
    });

    it('refuses a repeat', () => {
      expect(problemOf({ ...DOCS, kind: ['api', 'api'] }).problem).to.equal('repeats "api"');
    });

    // Other tools do not have the field, so a file that works elsewhere is told what it is for.
    [undefined, [], 7].forEach((kind) => {
      it(`says what the field is for when it is ${JSON.stringify(kind)}`, () => {
        const finding = problemOf({ ...DOCS, kind });

        expect(finding.field).to.equal('mcpServers.acme-docs.kind');
        expect(finding.problem).to.equal(
          'is missing (docs, api or other); APIMatic uses it to tell agents when to use the server'
        );
      });
    });
  });

  describe('description', () => {
    [undefined, '', '   '].forEach((description) => {
      it(`says what the field is for when it is ${JSON.stringify(description)}`, () => {
        expect(problemOf({ ...DOCS, description })).to.deep.equal({
          field: 'mcpServers.acme-docs.description',
          problem: 'is missing; APIMatic uses it to tell agents when to use the server'
        });
      });
    });

    it('is not one line when a line break ends it, as the service reads it', () => {
      expect(McpServersFile.descriptionProblem('Search the guides.\n')).to.equal('must be one line');
    });

    it('must be one line', () => {
      expect(problemOf({ ...DOCS, description: 'Search the guides.\nAnd the reference.' }).problem).to.equal(
        'must be one line'
      );
    });

    it('is told plainly that it is missing when the create route asks', () => {
      expect(McpServersFile.descriptionProblem('')).to.equal('is missing');
    });
  });

  it('reports every finding of every server together', () => {
    const findings = findingsFor({
      acme_docs: { ...DOCS, url: 'http://docs.acme.com' },
      'acme-api': { type: 'stdio', url: 'https://api.acme.com/mcp' }
    });

    expect(findings.map((finding) => finding.field)).to.deep.equal([
      'mcpServers.acme_docs',
      'mcpServers.acme_docs.url',
      'mcpServers.acme-api.type',
      'mcpServers.acme-api.kind',
      'mcpServers.acme-api.description'
    ]);
  });

  describe('what it leaves alone', () => {
    const FULL = {
      $comment: 'kept',
      mcpServers: {
        'acme-docs': {
          ...DOCS,
          headers: { 'X-Team': 'docs' },
          headersHelper: 'node headers.js',
          oauth: { clientId: 'acme' },
          timeout: 30,
          alwaysLoad: true,
          somethingNew: { nested: [1, 2] }
        }
      }
    };

    it('writes back every key it does not model, around the servers and inside them', () => {
      expect(JSON.parse(parsed(FULL).serialize())).to.deep.equal(FULL);
    });
  });

  describe('from', () => {
    const SERVERS: McpServer[] = [
      { name: 'acme-docs', type: 'http', url: 'https://docs.acme.com/mcp', kind: ['docs'], description: 'Guides.' },
      { name: 'acme-live', type: 'ws', url: 'wss://live.acme.com/mcp', kind: ['api', 'other'], description: 'Live.' }
    ];

    it('writes the servers under their names, in the order given, as a file it reads back', () => {
      const text = McpServersFile.from(SERVERS).serialize();

      expect(JSON.parse(text)).to.deep.equal({
        mcpServers: {
          'acme-docs': { type: 'http', url: 'https://docs.acme.com/mcp', kind: ['docs'], description: 'Guides.' },
          'acme-live': { type: 'ws', url: 'wss://live.acme.com/mcp', kind: ['api', 'other'], description: 'Live.' }
        }
      });
      expect(text.endsWith('}\n')).to.be.true;
      expect(McpServersFile.parse(text)._unsafeUnwrap().count()).to.equal(2);
    });
  });

  describe('literalSecrets', () => {
    const withHeaders = (headers: object) => parsed({ mcpServers: { 'acme-docs': { ...DOCS, headers } } });

    ['Authorization', 'authorization', 'Proxy-Authorization', 'X-API-Key', 'x-acme-token', 'Client-Secret'].forEach(
      (header) => {
        it(`names ${header} when its value is written out`, () => {
          expect(withHeaders({ [header]: 'abc123' }).literalSecrets()).to.deep.equal([
            `mcpServers.acme-docs.headers.${header}`
          ]);
        });
      }
    );

    it('passes a value that holds a variable', () => {
      expect(withHeaders({ Authorization: 'Bearer ${ACME_TOKEN}' }).literalSecrets()).to.deep.equal([]);
    });

    it('passes a header that names no credential', () => {
      expect(withHeaders({ 'X-Team': 'docs', Accept: 'application/json' }).literalSecrets()).to.deep.equal([]);
    });

    it('finds nothing in a server without headers', () => {
      expect(parsed({ mcpServers: { 'acme-docs': DOCS } }).literalSecrets()).to.deep.equal([]);
    });

    describe('in the URL', () => {
      const withUrl = (url: string) => parsed({ mcpServers: { 'acme-docs': { ...DOCS, url } } }).literalSecrets();

      [
        'https://user:pass@mcp.acme.com/mcp',
        'https://sk-123@mcp.acme.com/mcp',
        'https://mcp.acme.com/sse?api_key=sk-123',
        'https://mcp.acme.com/sse?team=docs&access_token=abc#top',
        '${ACME_HOST}/mcp?client_secret=abc'
      ].forEach((url) => {
        it(`names the URL for ${url}`, () => {
          expect(withUrl(url)).to.deep.equal(['mcpServers.acme-docs.url']);
        });
      });

      [
        'https://mcp.acme.com/mcp',
        'https://user:${ACME_PASSWORD}@mcp.acme.com/mcp',
        'https://${ACME_TOKEN}@mcp.acme.com/mcp',
        'https://mcp.acme.com/sse?api_key=${ACME_KEY}',
        'https://mcp.acme.com/sse?team=docs&page=2',
        'https://mcp.acme.com/docs/@latest?api_key='
      ].forEach((url) => {
        it(`passes ${url}`, () => {
          expect(withUrl(url)).to.deep.equal([]);
        });
      });

      it('goes ahead of the headers of the same server', () => {
        const server = { ...DOCS, url: 'https://mcp.acme.com/sse?token=abc', headers: { 'X-API-Key': 'abc' } };

        expect(parsed({ mcpServers: { 'acme-docs': server } }).literalSecrets()).to.deep.equal([
          'mcpServers.acme-docs.url',
          'mcpServers.acme-docs.headers.X-API-Key'
        ]);
      });
    });
  });
});
