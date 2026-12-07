import { expect } from 'chai';
import fs from 'node:fs';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { envInfo } from '../../src/infrastructure/env-info.js';
import { ApiService } from '../../src/infrastructure/services/api-service.js';
import { ValidationService } from '../../src/infrastructure/services/validation-service.js';
import { DirectoryPath } from '../../src/types/file/directoryPath.js';
import { FilePath } from '../../src/types/file/filePath.js';
import { withoutEnvironment } from '../helpers/environment.js';

describe('envInfo with a self-hosted engine', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');
  const baseUrl = withoutEnvironment('APIMATIC_BASE_URL');

  it('is not self-hosted until APIMATIC_ENGINE_URL is set', () => {
    expect(envInfo.isSelfHosted()).to.be.false;
    expect(envInfo.selfHostedEngineUrl()).to.be.undefined;
  });

  // A pipeline passes a variable it has no value for as blank; an env file may write that as an empty pair of quotes.
  for (const blank of ['', '  ', '""', "''"]) {
    it(`treats an APIMATIC_ENGINE_URL of '${blank}' as unset`, () => {
      engineUrl.set(blank);

      expect(envInfo.isSelfHosted()).to.be.false;
    });
  }

  it('sends API requests to the engine', () => {
    engineUrl.set('http://engine.internal:8080');

    expect(envInfo.isSelfHosted()).to.be.true;
    expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080/');
  });

  it('keeps a path the engine is served under', () => {
    engineUrl.set('https://tools.internal/generation');

    expect(envInfo.getBaseUrl()).to.equal('https://tools.internal/generation');
  });

  // The API client calls a URL only when it starts with a lower-case scheme and `//`.
  for (const typed of ['HTTP://Engine.Internal:8080', 'http:/engine.internal:8080', 'http:engine.internal:8080']) {
    it(`reads '${typed}' as the URL it stands for`, () => {
      engineUrl.set(typed);

      expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080/');
    });
  }

  it('reads a doubled slash in the path as one', () => {
    engineUrl.set('http://engine.internal:8080//tools///generation/');

    expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080/tools/generation/');
  });

  it('leaves a query string out of the engine URL', () => {
    engineUrl.set('http://engine.internal:8080/?debug=1');

    expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080/');
  });

  // `set NAME=value && command` in cmd.exe stores the space before `&&` in the value.
  it('ignores spaces around the engine URL', () => {
    engineUrl.set(' http://engine.internal:8080 ');

    expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080/');
  });

  // `set NAME="value"` in cmd.exe and a Docker env file both store the quotes in the value.
  for (const quoted of ['"http://engine.internal:8080"', "'http://engine.internal:8080'"]) {
    it(`ignores the quotes around an APIMATIC_ENGINE_URL of '${quoted}'`, () => {
      engineUrl.set(quoted);

      expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080/');
    });
  }

  for (const unusable of [
    'engine.internal:8080',
    'ftp://engine.internal',
    '/',
    'https://',
    'http://engine.internal:99999',
    '"http://engine.internal:8080',
    // Refused rather than called without the username or password the value holds.
    'http://user:secret@engine.internal:8080',
    'http://user@engine.internal:8080',
    'http://:secret@engine.internal:8080'
  ]) {
    it(`is self-hosted with no engine URL when APIMATIC_ENGINE_URL is '${unusable}'`, () => {
      engineUrl.set(unusable);

      expect(envInfo.isSelfHosted()).to.be.true;
      expect(envInfo.selfHostedEngineUrl()).to.be.undefined;
    });
  }

  it('prefers the engine over APIMATIC_BASE_URL', () => {
    baseUrl.set('https://api.example.test;https://auth.example.test;https://publishing.example.test');
    engineUrl.set('http://engine.internal:8080');

    expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080/');
  });

  describe('requests', () => {
    const requests: { line: string; authorization: string | undefined }[] = [];
    let engine: http.Server;
    let workDir: string;

    before(async () => {
      engine = http.createServer((req, res) => {
        requests.push({ line: `${req.method} ${req.url}`, authorization: req.headers.authorization });
        req.resume().on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ Email: 'dev@example.test' }));
        });
      });
      await new Promise<void>((resolve) => engine.listen(0, '127.0.0.1', resolve));
      workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'self-hosted-'));
    });

    after(async () => {
      fs.rmSync(workDir, { recursive: true, force: true });
      await new Promise<void>((resolve, reject) => engine.close((error) => (error ? reject(error) : resolve())));
    });

    beforeEach(() => {
      requests.length = 0;
      // As a person may type it: the two HTTP clients each read a scheme's case, a doubled slash and a trailing slash their own way.
      engineUrl.set(`HTTP://127.0.0.1:${(engine.address() as AddressInfo).port}//engine/`);
    });

    it('ask the engine for the account, with the auth key', async () => {
      const account = await new ApiService().getAccountInfo(new DirectoryPath(workDir), 'bash', 'auth-key');

      expect(account.isOk()).to.be.true;
      expect(requests).to.deep.equal([{ line: 'GET /engine/account/profile', authorization: 'X-Auth-Key auth-key' }]);
    });

    it('ask the engine to validate a spec, with the auth key', async () => {
      const spec = path.join(workDir, 'openapi.json');
      fs.writeFileSync(spec, '{}');

      await new ValidationService(new DirectoryPath(workDir)).validateViaFile({
        file: FilePath.create(spec)!,
        commandMetadata: { commandName: 'api:validate', shell: 'bash' },
        authKey: 'auth-key'
      });

      expect(requests).to.deep.equal([
        { line: 'POST /engine/validation/v2/validate-via-file', authorization: 'X-Auth-Key auth-key' }
      ]);
    });
  });
});
