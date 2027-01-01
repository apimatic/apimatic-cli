import { expect } from 'chai';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Buffer } from 'node:buffer';
import { Status } from '@apimatic/sdk';
import { SdkGenerationService } from '../../../src/infrastructure/services/sdk-generation-service';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { FilePath } from '../../../src/types/file/filePath';
import { defaultStability, Language, Stability } from '../../../src/types/sdk/generate';
import { ServiceError, ServiceErrorCode } from '../../../src/infrastructure/service-error';
import { envInfo } from '../../../src/infrastructure/env-info';
import { withoutEnvironment } from '../../helpers/environment';

describe('SdkGenerationService generation status polling', () => {
  withoutEnvironment('APIMATIC_ENGINE_URL');
  const GENERATION_ID = '11111111-2222-3333-4444-555555555555';
  const AUTH_KEY = 'test-auth-key';
  const metadata = { commandName: 'portal generate', shell: 'bash' };

  let server: http.Server;
  let workDir: string;
  let buildPath: FilePath;
  let configDir: DirectoryPath;
  let service: SdkGenerationService;
  let respondToStatus: (res: http.ServerResponse, attempt: number) => void;
  let respondToGeneration: (res: http.ServerResponse) => void;
  let respondToDownload: (res: http.ServerResponse) => void;
  const generationRequests: { url: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
  const statusRequests: { url: string; headers: http.IncomingHttpHeaders }[] = [];
  const downloadRequests: { url: string; headers: http.IncomingHttpHeaders }[] = [];

  const json = (res: http.ServerResponse, statusCode: number, body: unknown) => {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  // The API redirects to the download location on completion rather than
  // reporting a Completed status body.
  const redirectToDownload = (res: http.ServerResponse) => {
    res.writeHead(302, { Location: `/${GENERATION_ID}/download` });
    res.end();
  };

  const statusBody = (body: unknown) => (res: http.ServerResponse) => json(res, 200, body);

  const acceptGeneration = (res: http.ServerResponse) =>
    json(res, 202, {
      id: GENERATION_ID,
      links: {
        status: `/sdk/v2/${GENERATION_ID}/status`,
        download: `/sdk/v2/${GENERATION_ID}/download`
      }
    });

  const serveSdk = (res: http.ServerResponse) => {
    res.writeHead(200, { 'Content-Type': 'application/zip' });
    res.end(Buffer.from('PK generated-artifact'));
  };

  const drain = async (stream: NodeJS.ReadableStream) => {
    let size = 0;
    for await (const chunk of stream) size += chunk.length;
    return size;
  };

  before(async () => {
    server = http.createServer((req, res) => {
      const url = req.url ?? '';

      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          generationRequests.push({ url, headers: req.headers, body: Buffer.concat(chunks).toString() });
          respondToGeneration(res);
        });
        return;
      }

      if (url.endsWith('/status')) {
        statusRequests.push({ url, headers: req.headers });
        respondToStatus(res, statusRequests.length);
        return;
      }

      if (url.endsWith('/download')) {
        downloadRequests.push({ url, headers: req.headers });
        respondToDownload(res);
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    process.env.APIMATIC_BASE_URL = `http://127.0.0.1:${port}`;

    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-service-'));
    const buildFile = path.join(workDir, 'build.zip');
    fs.writeFileSync(buildFile, Buffer.from('PK build-input'));
    buildPath = FilePath.create(buildFile)!;
    // No config.json here, so the explicit authKey is used.
    configDir = new DirectoryPath(workDir);
    // Near-zero poll interval so the suite is not paced by the 3s production default.
    service = new SdkGenerationService({ pollIntervalMs: 1 });
  });

  after(async () => {
    delete process.env.APIMATIC_BASE_URL;
    (envInfo.constructor as unknown as { cachedBaseUrl?: string }).cachedBaseUrl = undefined;
    fs.rmSync(workDir, { recursive: true, force: true });
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  beforeEach(() => {
    statusRequests.length = 0;
    generationRequests.length = 0;
    downloadRequests.length = 0;
    respondToGeneration = acceptGeneration;
    respondToDownload = serveSdk;
  });

  const errorFrom = (result: { _unsafeUnwrapErr(): unknown }) => result._unsafeUnwrapErr() as ServiceError;

  describe('generateSdk', () => {
    const generateSdk = (includeTests = false) =>
      service.generateSdk(buildPath, Language.TYPESCRIPT, Stability.BETA, includeTests, configDir, metadata, AUTH_KEY);

    for (const includeTests of [true, false]) {
      it(`sends includeTests=${includeTests} as a form field`, async () => {
        respondToStatus = (res) => redirectToDownload(res);

        await drain((await generateSdk(includeTests))._unsafeUnwrap());

        expect(generationRequests[0].body).to.contain(`name="includeTests"\r\n\r\n${includeTests}\r\n`);
      });
    }

    it('posts the build to /sdk/v2 with the language, the stability and the auth key', async () => {
      respondToStatus = (res) => redirectToDownload(res);

      await drain((await generateSdk())._unsafeUnwrap());

      expect(generationRequests.map((request) => request.url)).to.deep.equal(['/sdk/v2']);
      expect(generationRequests[0].headers.authorization).to.equal(`X-Auth-Key ${AUTH_KEY}`);
      expect(generationRequests[0].body).to.contain('name="file"; filename="build.zip"');
      expect(generationRequests[0].body).to.contain('name="language"\r\n\r\ntypescript\r\n');
      expect(generationRequests[0].body).to.contain('name="stability"\r\n\r\nbeta\r\n');
    });

    it('reports the reason a generation request was refused as a bad request', async () => {
      respondToGeneration = (res) =>
        json(res, 400, {
          title: 'One or more validation errors occurred.',
          errors: { file: ['The build file is not a valid zip archive.'] }
        });

      const result = await generateSdk();

      expect(errorFrom(result).code).to.equal(ServiceErrorCode.BadRequest);
      expect(errorFrom(result).errorMessage).to.equal(
        'One or more validation errors occurred.\n- The build file is not a valid zip archive.'
      );
      expect(statusRequests).to.be.empty;
    });

    it('tells the user to log in when the generation request is unauthorized', async () => {
      respondToGeneration = (res) => json(res, 401, { message: 'Authorization has been denied for this request.' });

      const result = await generateSdk();

      expect(errorFrom(result).code).to.equal(ServiceErrorCode.UnAuthorized);
      expect(errorFrom(result).errorMessage).to.contain('to log in via browser');
    });

    it('asks nothing of the API without an auth key', async () => {
      const result = await service.generateSdk(
        buildPath,
        Language.TYPESCRIPT,
        Stability.BETA,
        false,
        configDir,
        metadata,
        null
      );

      expect(errorFrom(result).code).to.equal(ServiceErrorCode.UnAuthorized);
      expect(errorFrom(result).errorMessage).to.contain('to log in via browser');
      expect(generationRequests).to.be.empty;
    });

    it('polls the v4 status path and downloads once complete', async () => {
      respondToStatus = (res) => redirectToDownload(res);

      const result = await generateSdk();

      expect(result.isOk(), 'generation should succeed').to.be.true;
      expect(await drain(result._unsafeUnwrap())).to.be.greaterThan(0);
      expect(statusRequests.map((request) => request.url)).to.deep.equal([`/sdk/v2/${GENERATION_ID}/status`]);
      expect(downloadRequests.map((request) => request.url)).to.deep.equal([`/sdk/v2/${GENERATION_ID}/download`]);
      expect(downloadRequests[0].headers.authorization).to.equal(`X-Auth-Key ${AUTH_KEY}`);
    });

    it('points an expired key at the login command when the download 401s', async () => {
      respondToStatus = (res) => redirectToDownload(res);
      respondToDownload = (res) => {
        res.writeHead(401);
        res.end();
      };

      const error = errorFrom(await generateSdk());

      expect(error.code).to.equal(ServiceErrorCode.UnAuthorized);
      expect(error.errorMessage).to.equal(ServiceError.unauthorizedWithHint(null).errorMessage);
    });

    it('maps a failed download onto a server error', async () => {
      respondToStatus = (res) => redirectToDownload(res);
      respondToDownload = (res) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ title: 'boom' }));
      };

      expect(errorFrom(await generateSdk()).code).to.equal(ServiceErrorCode.ServerError);
    });

    // v4 renders Java and PHP at beta alone, and the service refuses stable for them, so an unasked run sends beta.
    for (const language of [Language.JAVA, Language.PHP]) {
      it(`asks for ${language} at the level a run that names none takes`, async () => {
        respondToStatus = (res) => redirectToDownload(res);

        const result = await service.generateSdk(
          buildPath,
          language,
          defaultStability(language),
          false,
          configDir,
          metadata,
          AUTH_KEY
        );

        expect(result.isOk(), 'generation should succeed').to.be.true;
        expect(generationRequests[0].body).to.contain(`name="language"\r\n\r\n${language}\r\n`);
        expect(generationRequests[0].body).to.contain('name="stability"\r\n\r\nbeta\r\n');
      });
    }

    it('turns the HTML sdk generation embeds in messages into lines under their bullet', async () => {
      const message =
        'Main API definition file could not be identified as provided file(s) are either invalid or are in an ' +
        'unrecognized/unsupported format.  (<a href="https://docs.apimatic.io/rulesets/input-file-validation/' +
        'main-file-known-format" target="_blank" rel="nofollow">View Details</a>)<br/><b>Error</b>: ' +
        '<i><code>Directory does not contain any valid API description file.</code></i>. ';
      respondToStatus = statusBody({ status: Status.ValidationError, errors: { importSummary: [message] } });

      const result = await generateSdk();

      expect(errorFrom(result).errorMessage).to.equal(
        'One or more validation errors occurred.\n' +
          '- Main API definition file could not be identified as provided file(s) are either invalid or are in an ' +
          'unrecognized/unsupported format.  (https://docs.apimatic.io/rulesets/input-file-validation/' +
          'main-file-known-format)\n' +
          '  Error: Directory does not contain any valid API description file..'
      );
    });
  });
  // The timeout message names the flow it came from, so its wiring is pinned here.
  // Before the shared poller this polled a stuck generation forever.
  describe('giving up on a generation that never finishes', () => {
    const impatient = () => new SdkGenerationService({ pollIntervalMs: 1, generationTimeoutMs: 15 });

    beforeEach(() => {
      respondToStatus = statusBody({ status: Status.InProgress });
    });

    it('bounds sdk generation', async () => {
      const result = await impatient().generateSdk(
        buildPath,
        Language.TYPESCRIPT,
        Stability.BETA,
        false,
        configDir,
        metadata,
        AUTH_KEY
      );

      expect(errorFrom(result).code).to.equal(ServiceErrorCode.Timeout);
      expect(errorFrom(result).errorMessage).to.equal('SDK generation timed out.');
    });

    it('gives up on a status request that never answers', async () => {
      // The budget above is only read once a status call returns, so it cannot end a run
      // whose poll hangs. Only the request timeout can, which is why one is set.
      respondToStatus = () => {};

      const bounded = new SdkGenerationService({ pollIntervalMs: 1, generationTimeoutMs: 5_000, requestTimeoutMs: 30 });

      const result = await bounded.generateSdk(
        buildPath,
        Language.TYPESCRIPT,
        Stability.BETA,
        false,
        configDir,
        metadata,
        AUTH_KEY
      );

      expect(errorFrom(result).code).to.equal(ServiceErrorCode.NetworkError);
    });
  });
});
