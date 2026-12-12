import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { LoginPrompts } from '../../../src/prompts/auth/login.js';
import { withoutEnvironment } from '../../helpers/environment.js';

describe('LoginPrompts', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');

  afterEach(() => {
    sinon.restore();
  });

  it('points a self-hosted user from browser login to the license token', () => {
    engineUrl.set('http://engine.internal:8080');
    const error = sinon.stub(log, 'error');

    new LoginPrompts().browserLoginNotAvailableWhenSelfHosted();

    expect(stripVTControlCharacters(String(error.firstCall.args[0]))).to.equal(
      'Browser login is not available while APIMATIC_ENGINE_URL is set. ' +
        'Please run apimatic auth login --auth-key={license-token} to log in with your license token.'
    );
  });
});
