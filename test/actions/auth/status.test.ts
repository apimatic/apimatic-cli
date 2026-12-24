import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import { err } from 'neverthrow';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { StatusAction } from '../../../src/actions/auth/status.js';
import { ServiceError } from '../../../src/infrastructure/service-error.js';
import { ApiService } from '../../../src/infrastructure/services/api-service.js';
import { StatusPrompts } from '../../../src/prompts/auth/status.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { withoutEnvironment } from '../../helpers/environment.js';

describe('StatusAction with a self-hosted engine', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');
  const remedy = 'Please run apimatic auth login --auth-key={license-token} to log in with your license token.';
  let configDirectory: string;
  let error: sinon.SinonStub;

  const status = () =>
    new StatusAction(new DirectoryPath(configDirectory), { commandName: 'auth:status', shell: 'bash' }).execute(null);

  beforeEach(() => {
    configDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'status-'));
    engineUrl.set('http://engine.internal:8080');
    error = sinon.stub(log, 'error');
  });

  afterEach(() => {
    sinon.restore();
    fs.rmSync(configDirectory, { recursive: true, force: true });
  });

  it('points to the license token when none is stored, without asking the engine', async () => {
    const getAccountInfo = sinon.stub(ApiService.prototype, 'getAccountInfo');

    const result = await status();

    expect(result.isFailed()).to.be.true;
    expect(getAccountInfo.called).to.be.false;
    expect(stripVTControlCharacters(String(error.firstCall.args[0]))).to.equal(
      `Authorization has been denied for this request. ${remedy}`
    );
  });

  it('says the license token was refused when the engine refuses the stored one', async () => {
    fs.writeFileSync(
      path.join(configDirectory, 'config.json'),
      JSON.stringify({ email: 'dev@example.test', authKey: 'expired-token' })
    );
    sinon.stub(ApiService.prototype, 'getAccountInfo').resolves(err(ServiceError.UnAuthorized));
    sinon.stub(StatusPrompts.prototype, 'accountInfoSpinner').callsFake((accountInfo) => accountInfo);

    const result = await status();

    expect(result.isFailed()).to.be.true;
    expect(stripVTControlCharacters(String(error.firstCall.args[0]))).to.equal(
      `Invalid license token provided. ${remedy}`
    );
  });
});
