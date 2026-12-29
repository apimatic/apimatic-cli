import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { AddressInfo } from 'node:net';
import { Buffer } from 'node:buffer';
import AdmZip from 'adm-zip';
import { expect } from 'chai';
import { PortalArtifactsService } from '../../../src/infrastructure/services/portal-artifacts-service';
import { ServiceError, ServiceErrorCode } from '../../../src/infrastructure/service-error';
import { ZipService } from '../../../src/infrastructure/zip-service';
import { envInfo } from '../../../src/infrastructure/env-info';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { FileName } from '../../../src/types/file/fileName';
import { FilePath } from '../../../src/types/file/filePath';

const GENERATION_ID = '11111111-2222-3333-4444-555555555555';
const AUTH_KEY = 'test-auth-key';
const metadata = { commandName: 'portal generate', shell: 'bash' };

const CATALOG = {
  paths: { '/payments': { get: { 'sample-a': 'client.payments.list()' } } }
};

describe('PortalArtifactsService', () => {
  let server: http.Server;
  let workDir: string;
  let source: DirectoryPath;
  let build: FilePath;
  let configDir: DirectoryPath;
  let service: PortalArtifactsService;

  /** What the endpoint will answer the download with, built fresh per test. */
  let artifactsZip: Buffer;
  let respondToStatus: (res: http.ServerResponse) => void;
  let postedBody: Buffer;

  const json = (res: http.ServerResponse, statusCode: number, body: unknown) => {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  const statusBody = (body: unknown) => (res: http.ServerResponse) => json(res, 200, body);

  /** Lays a artifactsZip out on disk exactly as the endpoint does, then zips it. */
  const artifactsZipOf = async (entries: Record<string, string | Buffer>): Promise<Buffer> => {
    const staging = path.join(workDir, `artifacts-${Math.random().toString(36).slice(2)}`);
    for (const [entry, contents] of Object.entries(entries)) {
      const file = path.join(staging, entry);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, contents);
    }
    fs.mkdirSync(staging, { recursive: true });

    const zipPath = new FilePath(new DirectoryPath(workDir), new FileName(`${path.basename(staging)}.zip`));
    (await new ZipService().archive(new DirectoryPath(staging), zipPath))._unsafeUnwrap();
    return fs.readFileSync(zipPath.toString());
  };

  const generate = async (into?: string) => {
    const destination = into ?? fs.mkdtempSync(path.join(workDir, 'into-'));
    return await service.generate(build, new DirectoryPath(destination), configDir, metadata, AUTH_KEY);
  };

  before(async () => {
    server = http.createServer((req, res) => {
      const url = req.url ?? '';

      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          postedBody = Buffer.concat(chunks);
          json(res, 202, { id: GENERATION_ID });
        });
        return;
      }

      if (url.endsWith('/status')) {
        respondToStatus(res);
        return;
      }

      if (url.endsWith('/download')) {
        res.writeHead(200, { 'Content-Type': 'application/zip' });
        res.end(artifactsZip);
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    process.env.APIMATIC_BASE_URL = `http://127.0.0.1:${port}`;

    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-artifacts-'));

    // The build the service uploads: a zipped source directory.
    const sourceDir = path.join(workDir, 'src');
    fs.mkdirSync(path.join(sourceDir, 'spec'), { recursive: true });
    fs.writeFileSync(path.join(sourceDir, 'apimatic.json'), JSON.stringify({ schemaVersion: 1 }));
    fs.writeFileSync(path.join(sourceDir, 'spec', 'openapi.json'), '{}');
    source = new DirectoryPath(sourceDir);
    build = new FilePath(new DirectoryPath(workDir), new FileName('build.zip'));
    (await new ZipService().archive(source, build))._unsafeUnwrap();

    // No config.json here, so the explicit authKey is used.
    configDir = new DirectoryPath(workDir);
    // Near-zero poll interval so the suite is not paced by the 3s production default.
    service = new PortalArtifactsService({ pollIntervalMs: 1 });
  });

  after(async () => {
    delete process.env.APIMATIC_BASE_URL;
    (envInfo.constructor as unknown as { cachedBaseUrl?: string }).cachedBaseUrl = undefined;
    fs.rmSync(workDir, { recursive: true, force: true });
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  beforeEach(async () => {
    respondToStatus = statusBody({ status: 'Completed' });
    artifactsZip = await artifactsZipOf({});
  });

  describe('a run that delivers everything', () => {
    beforeEach(async () => {
      artifactsZip = await artifactsZipOf({
        'sdk/csharp.zip': 'PK csharp-sdk',
        'sdk/typescript.zip': 'PK typescript-sdk',
        'docs/csharp.json': JSON.stringify({ gettingStarted: '## Installation\n\ndotnet add package Calc\n' }),
        'docs/typescript.json': JSON.stringify({ gettingStarted: '## Installation\n\nnpm install calc\n' }),
        'code-samples/csharp.json': JSON.stringify(CATALOG),
        'plugin.zip': 'PK plugin'
      });
    });

    it("reads each language's SDK docs, keyed as its SDK is", async () => {
      const artifacts = (await generate())._unsafeUnwrap();

      expect([...artifacts.sdkDocs.keys()].sort()).to.deep.equal(['csharp', 'typescript']);
      expect(artifacts.sdkDocs.get('typescript')).to.equal('## Installation\n\nnpm install calc\n');
    });

    it('reads a catalog per language into the samples the build merges', async () => {
      const artifacts = (await generate())._unsafeUnwrap();

      const { paths } = artifacts.codeSampleCatalogs.placedOn([], source.join('spec')).toJson();
      expect(paths['/payments'].GET.map((sample) => sample.lang)).to.deep.equal(['csharp']);
    });

    // Keyed by the delivered name rather than parsed, so placement is a copy under the same name.
    it('names each SDK by the file it arrived as', async () => {
      const artifacts = (await generate())._unsafeUnwrap();

      expect([...artifacts.sdks.keys()].sort()).to.deep.equal(['csharp', 'typescript']);
      expect(fs.readFileSync(artifacts.sdks.get('csharp')!.toString(), 'utf8')).to.equal('PK csharp-sdk');
    });

    it('says the plugin holds no MCP servers when its archive has no .mcp.json, or cannot be read', async () => {
      expect((await generate())._unsafeUnwrap().pluginHoldsMcpServers).to.be.false;
    });

    it('says the plugin holds the MCP servers when its archive has .mcp.json at its root', async () => {
      const plugin = new AdmZip();
      plugin.addFile('README.md', Buffer.from('# plugin'));
      plugin.addFile('.mcp.json', Buffer.from('{}'));
      artifactsZip = await artifactsZipOf({ 'plugin.zip': plugin.toBuffer() });

      expect((await generate())._unsafeUnwrap().pluginHoldsMcpServers).to.be.true;
    });

    it('hands back the plugin archive', async () => {
      const artifacts = (await generate())._unsafeUnwrap();

      expect(artifacts.plugin).to.not.be.undefined;
      expect(fs.readFileSync(artifacts.plugin!.toString(), 'utf8')).to.equal('PK plugin');
    });

    it('unpacks into the directory it was given, and nowhere else', async () => {
      const into = fs.mkdtempSync(path.join(workDir, 'into-'));

      const artifacts = (await generate(into))._unsafeUnwrap();

      expect(artifacts.plugin!.toString()).to.have.string(into);
    });
  });

  // A portal that declares no languages and no plugin is a valid run. It must not look like a
  // failure, or a docs-only portal could never be built.
  describe('a run that delivers nothing', () => {
    it('succeeds with no samples, no SDKs and no plugin', async () => {
      const artifacts = (await generate())._unsafeUnwrap();

      expect(artifacts.codeSampleCatalogs.isEmpty()).to.be.true;
      expect(artifacts.sdks.size).to.equal(0);
      expect(artifacts.sdkDocs.size).to.equal(0);
      expect(artifacts.plugin).to.be.undefined;
    });
  });

  // How a finished run actually reports itself: the gateway redirects the status to the download
  // rather than answering `Completed`, the same as it does for plugin generation. Read against the
  // deployed service, which never sends a status body saying the run is done.
  describe('a run the gateway reports by redirecting', () => {
    beforeEach(async () => {
      artifactsZip = await artifactsZipOf({ 'sdk/typescript.zip': 'PK typescript-sdk', 'plugin.zip': 'PK plugin' });
      respondToStatus = (res) => {
        res.writeHead(302, { Location: `/portal-artifacts/${GENERATION_ID}/download` });
        res.end();
      };
    });

    it('takes the redirect as the run having finished, and downloads', async () => {
      const artifacts = (await generate())._unsafeUnwrap();

      expect([...artifacts.sdks.keys()]).to.deep.equal(['typescript']);
      expect(artifacts.plugin).to.not.be.undefined;
    });
  });

  it('uploads the build it is given', async () => {
    await generate();

    expect(postedBody.includes(fs.readFileSync(build.toString()))).to.be.true;
  });

  describe('a run that fails', () => {
    // All or nothing, and every reason at once: the user learns that two things went wrong.
    it('names every failed language and the plugin', async () => {
      respondToStatus = statusBody({
        status: 'ValidationError',
        errors: { csharp: ['SDK generation failed'], plugin: ['skills generation failed'] }
      });

      const error = (await generate())._unsafeUnwrapErr();

      expect(error.errorMessage).to.contain('csharp: SDK generation failed');
      expect(error.errorMessage).to.contain('plugin: skills generation failed');
    });

    // As the server words it for its own web page: a link, then details on lines of their own.
    it("names a problem with the specification as such, in the terminal's plain text", async () => {
      const message =
        'Discriminator property is not applicable.  (<a href="https://docs.apimatic.io/rule" target="_blank" ' +
        'rel="nofollow">View Details</a>)<br/><b>Source</b>: <i><code>API > Filter</code></i>. ';
      respondToStatus = statusBody({ status: 'ValidationError', errors: { validationSummary: [message] } });

      const error = (await generate())._unsafeUnwrapErr();

      expect(error.errorMessage).to.equal(
        'Portal artifacts could not be generated.\n' +
          '- API definition: Discriminator property is not applicable.  (https://docs.apimatic.io/rule)\n' +
          '  Source: API > Filter.'
      );
    });

    it('reports a subscription refusal as denied access', async () => {
      respondToStatus = statusBody({
        status: 'SubscriptionError',
        errors: { plugin: ['The context plugin is not allowed on your subscription'] }
      });

      const error = (await generate())._unsafeUnwrapErr();

      expect(error.code).to.equal(ServiceErrorCode.Forbidden);
      expect(error.errorMessage).to.contain('not allowed on your subscription');
    });

    it('bounds a generation that never finishes', async () => {
      respondToStatus = statusBody({ status: 'GeneratingArtifacts' });
      const impatient = new PortalArtifactsService({ pollIntervalMs: 1, generationTimeoutMs: 15 });

      const error = (
        await impatient.generate(
          build,
          new DirectoryPath(fs.mkdtempSync(path.join(workDir, 'into-'))),
          configDir,
          metadata,
          AUTH_KEY
        )
      )._unsafeUnwrapErr();

      expect(error.code).to.equal(ServiceErrorCode.Timeout);
      expect(error.errorMessage).to.contain('Portal artifacts generation timed out');
    });

    it('refuses a download that is not an archive', async () => {
      artifactsZip = Buffer.from('not a zip');

      expect((await generate())._unsafeUnwrapErr()).to.equal(ServiceError.InvalidResponse);
    });

    it('refuses a catalog for a language it cannot read, rather than leaving it out', async () => {
      artifactsZip = await artifactsZipOf({ 'code-samples/cobol.json': JSON.stringify(CATALOG) });

      expect((await generate())._unsafeUnwrapErr()).to.equal(ServiceError.InvalidResponse);
    });

    it('refuses a catalog that is not a catalog', async () => {
      artifactsZip = await artifactsZipOf({ 'code-samples/csharp.json': '{ not json' });

      expect((await generate())._unsafeUnwrapErr()).to.equal(ServiceError.InvalidResponse);
    });

    // The language's page would otherwise be published without its getting-started text.
    it('refuses SDK docs it cannot read, rather than leaving them out', async () => {
      for (const docs of ['{ not json', JSON.stringify({ title: 'Calc' }), JSON.stringify({ gettingStarted: 7 })]) {
        artifactsZip = await artifactsZipOf({ 'sdk/python.zip': 'PK python-sdk', 'docs/python.json': docs });

        expect((await generate())._unsafeUnwrapErr(), docs).to.equal(ServiceError.InvalidResponse);
      }
    });
  });

  it('asks for an auth key it does not have rather than calling without one', async () => {
    const error = (
      await service.generate(
        build,
        new DirectoryPath(fs.mkdtempSync(path.join(workDir, 'into-'))),
        configDir,
        metadata,
        null
      )
    )._unsafeUnwrapErr();

    expect(error.code).to.equal(ServiceErrorCode.UnAuthorized);
  });
});
