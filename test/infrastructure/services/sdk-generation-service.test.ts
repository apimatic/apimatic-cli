import { expect } from 'chai';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Buffer } from 'node:buffer';
import { LanguageRequest, SdkGenerationService } from '../../../src/infrastructure/services/sdk-generation-service';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { FilePath } from '../../../src/types/file/filePath';
import { Language } from '../../../src/types/sdk/generate';
import { ServiceError, ServiceErrorCode } from '../../../src/infrastructure/service-error';
import { envInfo } from '../../../src/infrastructure/env-info';
import { withoutEnvironment } from '../../helpers/environment';

describe('SdkGenerationService', () => {
  withoutEnvironment('APIMATIC_ENGINE_URL');
  const AUTH_KEY = 'test-auth-key';
  const ANSWER = Buffer.from('PK the outputs of one language');
  const metadata = { commandName: 'sdk generate', shell: 'bash' };
  const typescript: LanguageRequest = { language: Language.TYPESCRIPT, includeTests: false };

  let server: http.Server;
  let workDir: string;
  let spec: FilePath;
  let configDir: DirectoryPath;
  let respond: (res: http.ServerResponse) => void;
  const requests: { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }[] = [];

  const answerOutputs = (res: http.ServerResponse) => {
    res.writeHead(200, { 'Content-Type': 'application/zip' });
    res.end(ANSWER);
  };

  const refuse = (statusCode: number, body: unknown) => (res: http.ServerResponse) => {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  /** What the one form field of the upload held, read back as the engine reads it. */
  const requestPart = (body: string): unknown => {
    const start = body.indexOf('\r\n\r\n', body.indexOf('name="request"')) + 4;
    return JSON.parse(body.slice(start, body.indexOf('\r\n', start)));
  };

  before(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        requests.push({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: Buffer.concat(chunks).toString()
        });
        respond(res);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    process.env.APIMATIC_BASE_URL = `http://127.0.0.1:${port}`;

    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-service-'));
    const specFile = path.join(workDir, 'a-temporary-name');
    fs.writeFileSync(specFile, Buffer.from('PK the spec folder'));
    spec = FilePath.create(specFile)!;
    // No config.json here, so the explicit authKey is used.
    configDir = new DirectoryPath(workDir);
  });

  after(async () => {
    delete process.env.APIMATIC_BASE_URL;
    (envInfo.constructor as unknown as { cachedBaseUrl?: string }).cachedBaseUrl = undefined;
    fs.rmSync(workDir, { recursive: true, force: true });
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  beforeEach(() => {
    requests.length = 0;
    respond = answerOutputs;
  });

  const generateSdk = (request: LanguageRequest = typescript, authKey: string | null = AUTH_KEY) =>
    new SdkGenerationService().generateSdk(spec, request, configDir, metadata, authKey);

  const errorFrom = (result: { _unsafeUnwrapErr(): unknown }) => result._unsafeUnwrapErr() as ServiceError;

  it('asks for the SDK in one request, and answers the archive the engine sent', async () => {
    const answer = (await generateSdk())._unsafeUnwrap();

    expect(Buffer.from(answer).equals(ANSWER)).to.be.true;
    expect(requests.map(({ method, url }) => `${method} ${url}`)).to.deep.equal(['POST /artifacts/language']);
    expect(requests[0].headers.authorization).to.equal(`X-Auth-Key ${AUTH_KEY}`);
  });

  it('uploads the spec as a file part and the request as a form field', async () => {
    await generateSdk();

    const { body } = requests[0];
    expect(body).to.contain(
      'name="spec"; filename="spec.zip"\r\nContent-Type: application/zip\r\n\r\nPK the spec folder'
    );
    expect(body).to.contain('name="request"\r\n\r\n{');
  });

  it('sends the language and the tests choice alone when the project declares no package', async () => {
    await generateSdk({ language: Language.CSHARP, includeTests: true });

    expect(requestPart(requests[0].body)).to.deep.equal({ language: 'csharp', includeTests: true });
  });

  it('sends the package configuration and version as the project wrote them', async () => {
    const packageConfiguration = { name: '@acme/sdk', keywords: ['payments'], homepage: null };

    await generateSdk({ ...typescript, packageConfiguration, packageVersion: '1.4.0-beta.1' });

    expect(requestPart(requests[0].body)).to.deep.equal({
      language: 'typescript',
      includeTests: false,
      packageConfiguration,
      packageVersion: '1.4.0-beta.1'
    });
  });

  it('tells the user to log in when the engine refuses the key', async () => {
    respond = refuse(401, { message: 'Authorization has been denied for this request.' });

    const error = errorFrom(await generateSdk());

    expect(error.code).to.equal(ServiceErrorCode.UnAuthorized);
    expect(error.errorMessage).to.equal(ServiceError.unauthorizedWithHint(null).errorMessage);
  });

  it('asks nothing of the engine without an auth key', async () => {
    const error = errorFrom(await generateSdk(typescript, null));

    expect(error.code).to.equal(ServiceErrorCode.UnAuthorized);
    expect(error.errorMessage).to.contain('to log in via browser');
    expect(requests).to.be.empty;
  });

  it('maps an engine that fails onto a server error', async () => {
    respond = refuse(500, { message: 'The engine could not answer the request.' });

    expect(errorFrom(await generateSdk()).code).to.equal(ServiceErrorCode.ServerError);
  });

  it('gives up on a request that never answers', async () => {
    respond = () => {};

    const result = await new SdkGenerationService(30).generateSdk(spec, typescript, configDir, metadata, AUTH_KEY);

    expect(errorFrom(result).code).to.equal(ServiceErrorCode.NetworkError);
  });
});
