import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'chai';
import { ok } from 'neverthrow';
import nock from 'nock';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { LoginAction } from '../../../src/actions/auth/login.js';
import { getAuthInfo } from '../../../src/client-utils/auth-manager.js';
import { LauncherService } from '../../../src/infrastructure/launcher-service.js';
import { ApiService } from '../../../src/infrastructure/services/api-service.js';
import { AuthService } from '../../../src/infrastructure/services/auth-service.js';
import { LoginPrompts } from '../../../src/prompts/auth/login.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { withoutEnvironment } from '../../helpers/environment.js';

describe('LoginAction', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');
  let configDirectory: string;

  const action = () =>
    new LoginAction(new DirectoryPath(configDirectory), { commandName: 'auth:login', shell: 'bash' });

  beforeEach(() => {
    configDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'login-'));
  });

  afterEach(() => {
    sinon.restore();
    nock.cleanAll();
    fs.rmSync(configDirectory, { recursive: true, force: true });
  });

  // The launcher's usual CI check would leave the user waiting on a browser window that never opened.
  it('logs in through the browser on the APIMatic platform when no auth key is given', async () => {
    const refused = sinon.stub(LoginPrompts.prototype, 'browserLoginNotAvailableWhenSelfHosted');
    const openUrlInBrowser = sinon.stub(LauncherService.prototype, 'openUrlInBrowserEvenInCi').resolves();
    sinon.stub(AuthService.prototype, 'getDeviceLoginToken').resolves(ok({ apiKey: 'api-key' }));
    sinon.stub(ApiService.prototype, 'getAccountInfo').resolves(ok({ Email: 'dev@example.test' } as any));
    sinon.stub(LoginPrompts.prototype, 'accountInfoSpinner').callsFake((accountInfo) => accountInfo);
    sinon.stub(LoginPrompts.prototype, 'openBrowser');
    sinon.stub(LoginPrompts.prototype, 'loginSuccessful');

    const result = await action().execute();

    expect(result.isSuccess()).to.be.true;
    expect(openUrlInBrowser.calledOnce).to.be.true;
    expect(refused.called).to.be.false;
  });

  describe('with a self-hosted engine', () => {
    beforeEach(() => {
      engineUrl.set('http://engine.internal:8080');
    });

    // Browser login runs on the APIMatic platform, which a self-hosted setup does not call.
    it('fails without starting the browser login when no auth key is given', async () => {
      const refused = sinon.stub(LoginPrompts.prototype, 'browserLoginNotAvailableWhenSelfHosted');
      const openBrowser = sinon.stub(LoginPrompts.prototype, 'openBrowser');
      const deviceLoginUrl = sinon.stub(AuthService.prototype, 'getDeviceLoginUrl');

      const result = await action().execute();

      expect(result.isFailed()).to.be.true;
      expect(refused.calledOnce).to.be.true;
      expect(openBrowser.called).to.be.false;
      expect(deviceLoginUrl.called).to.be.false;
    });

    it('stores the license token', async () => {
      sinon.stub(ApiService.prototype, 'getAccountInfo').resolves(ok({ Email: 'dev@example.test' } as any));
      sinon.stub(LoginPrompts.prototype, 'accountInfoSpinner').callsFake((accountInfo) => accountInfo);
      const loggedIn = sinon.stub(LoginPrompts.prototype, 'loginSuccessful');

      const result = await action().execute('license-token');

      expect(result.isSuccess()).to.be.true;
      expect((await getAuthInfo(configDirectory))?.authKey).to.equal('license-token');
      expect(loggedIn.calledOnceWith('dev@example.test')).to.be.true;
    });

    it('stores nothing when the address answers with a page that is not an account', async () => {
      nock('http://engine.internal:8080')
        .get('/account/profile')
        .reply(200, '<html>Sign in</html>', { 'Content-Type': 'text/html' });
      sinon.stub(LoginPrompts.prototype, 'accountInfoSpinner').callsFake((accountInfo) => accountInfo);
      const loggedIn = sinon.stub(LoginPrompts.prototype, 'loginSuccessful');
      const error = sinon.stub(log, 'error');

      const result = await action().execute('license-token');

      expect(result.isFailed()).to.be.true;
      expect(loggedIn.called).to.be.false;
      expect(await getAuthInfo(configDirectory)).to.be.null;
      expect(String(error.firstCall.args[0])).to.equal(
        'The address in APIMATIC_ENGINE_URL did not answer like a self-hosted engine. ' +
          "Check that it is your engine's address."
      );
    });
  });
});
