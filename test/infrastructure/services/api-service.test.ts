import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'chai';
import nock from 'nock';
import { ServiceErrorCode } from '../../../src/infrastructure/service-error.js';
import { ApiService } from '../../../src/infrastructure/services/api-service.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { withoutEnvironment } from '../../helpers/environment.js';

const ENGINE_URL = 'http://engine.internal:8080';

describe('ApiService.getAccountInfo', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');
  let configDirectory: string;

  const accountInfo = () =>
    new ApiService().getAccountInfo(new DirectoryPath(configDirectory), 'bash', 'license-token');

  beforeEach(() => {
    configDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'api-service-'));
    engineUrl.set(ENGINE_URL);
  });

  afterEach(() => {
    nock.cleanAll();
    fs.rmSync(configDirectory, { recursive: true, force: true });
  });

  it('answers the account the engine returns', async () => {
    nock(ENGINE_URL).get('/account/profile').reply(200, { Email: 'dev@example.test' });

    expect((await accountInfo())._unsafeUnwrap().Email).to.equal('dev@example.test');
  });

  // An address that is not an engine, such as a gateway's sign-in page, answers 200 as well.
  it('refuses a page that is not an account', async () => {
    nock(ENGINE_URL).get('/account/profile').reply(200, '<html>Sign in</html>', { 'Content-Type': 'text/html' });

    expect((await accountInfo())._unsafeUnwrapErr().code).to.equal(ServiceErrorCode.InvalidResponse);
  });

  it('refuses JSON that holds no email', async () => {
    nock(ENGINE_URL).get('/account/profile').reply(200, { status: 'ok' });

    expect((await accountInfo())._unsafeUnwrapErr().code).to.equal(ServiceErrorCode.InvalidResponse);
  });
});
