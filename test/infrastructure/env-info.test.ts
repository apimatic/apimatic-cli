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

  it('sends API requests to the engine', () => {
    engineUrl.set('http://engine.internal:8080');

    expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080/');
  });

  it('prefers the engine over APIMATIC_BASE_URL', () => {
    baseUrl.set('https://api.example.test;https://auth.example.test;https://publishing.example.test');
    engineUrl.set('http://engine.internal:8080');

    expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080/');
  });

  it('never answers the APIMatic platform when APIMATIC_ENGINE_URL is unusable', () => {
    baseUrl.set('https://api.example.test;https://auth.example.test;https://publishing.example.test');
    engineUrl.set('ftp://engine.internal');

    expect(() => envInfo.getBaseUrl()).to.throw(/prerun hook/);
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
