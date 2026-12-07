import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { LoginPrompts } from '../../../src/prompts/auth/login.js';

describe('LoginPrompts', () => {
  afterEach(() => {
    sinon.restore();
  });

  it('points a self-hosted user from browser login to the auth key', () => {
    const error = sinon.stub(log, 'error');

    new LoginPrompts().browserLoginNotAvailableWhenSelfHosted();

    expect(stripVTControlCharacters(String(error.firstCall.args[0]))).to.equal(
      'Browser login is not available while APIMATIC_ENGINE_URL points the CLI at a self-hosted engine. ' +
        'Run apimatic auth login --auth-key={api-key} to log in with an auth key.'
    );
  });
});
