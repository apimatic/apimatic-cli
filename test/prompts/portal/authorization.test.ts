import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { reportAuthorizationFailure } from '../../../src/prompts/portal/authorization.js';
import { withoutEnvironment } from '../../helpers/environment.js';

describe('reportAuthorizationFailure', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');

  const unauthenticatedMessage = (): string => {
    const error = sinon.stub(log, 'error');
    reportAuthorizationFailure({ kind: 'unauthenticated' });
    return stripVTControlCharacters(String(error.firstCall.args[0]));
  };

  afterEach(() => {
    sinon.restore();
  });

  it('points a signed-out user to auth login', () => {
    expect(unauthenticatedMessage()).to.equal(
      'You need to be signed in to generate a portal. ' +
        'Please run apimatic auth login to log in via browser, ' +
        'or apimatic auth login --auth-key={api-key} to log in with an auth key.'
    );
  });

  it('points a signed-out user to the license token against a self-hosted engine', () => {
    engineUrl.set('http://engine.internal:8080');

    expect(unauthenticatedMessage()).to.equal(
      'You need to be signed in to generate a portal. ' +
        'Please run apimatic auth login --auth-key={license-token} to log in with your license token.'
    );
  });
});
