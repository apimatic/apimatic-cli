import { expect } from 'chai';
import sinon from 'sinon';
import { LoginAction } from '../../../src/actions/auth/login.js';
import { AuthService } from '../../../src/infrastructure/services/auth-service.js';
import { LoginPrompts } from '../../../src/prompts/auth/login.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';

describe('LoginAction with a self-hosted engine', () => {
  const action = () => new LoginAction(new DirectoryPath('unused'), { commandName: 'auth:login', shell: 'bash' });

  beforeEach(() => {
    process.env.APIMATIC_ENGINE_URL = 'http://engine.internal:8080';
  });

  afterEach(() => {
    delete process.env.APIMATIC_ENGINE_URL;
    sinon.restore();
  });

  // Browser login runs on APIMatic's cloud, so starting it would be a call out of the customer's network.
  it('fails without starting the browser login when no auth key is given', async () => {
    const refused = sinon.stub(LoginPrompts.prototype, 'browserLoginNeedsApimaticCloud');
    const openBrowser = sinon.stub(LoginPrompts.prototype, 'openBrowser');
    const deviceLoginUrl = sinon.stub(AuthService.prototype, 'getDeviceLoginUrl');

    const result = await action().execute();

    expect(result.isFailed()).to.be.true;
    expect(refused.calledOnce).to.be.true;
    expect(openBrowser.called).to.be.false;
    expect(deviceLoginUrl.called).to.be.false;
  });
});
