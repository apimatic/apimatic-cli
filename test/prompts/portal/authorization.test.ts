import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { reportAuthorizationFailure } from '../../../src/prompts/portal/authorization.js';

describe('reportAuthorizationFailure', () => {
  const unauthenticatedMessage = (selfHosted: boolean): string => {
    const error = sinon.stub(log, 'error');
    reportAuthorizationFailure({ kind: 'unauthenticated', selfHosted });
    return stripVTControlCharacters(String(error.firstCall.args[0]));
  };

  afterEach(() => {
    sinon.restore();
  });

  it('points a signed-out user to auth login', () => {
    expect(unauthenticatedMessage(false)).to.equal(
      'You need to be signed in to generate a portal. Run apimatic auth login, or pass a key with --auth-key.'
    );
  });

  it('points a signed-out user to the auth key against a self-hosted engine', () => {
    expect(unauthenticatedMessage(true)).to.equal(
      'You need to be signed in to generate a portal. ' +
        'Run apimatic auth login --auth-key={api-key} to store your key, or pass one with --auth-key.'
    );
  });
});
