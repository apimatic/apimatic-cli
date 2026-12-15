import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import { ServiceError, ServiceErrorCode } from '../../src/infrastructure/service-error.js';
import { withoutEnvironment } from '../helpers/environment.js';

describe('ServiceError.unauthorizedWithHint', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');
  const messageFor = (apiMessage: string | null): string =>
    stripVTControlCharacters(ServiceError.unauthorizedWithHint(apiMessage).errorMessage);

  it('is an unauthorized error', () => {
    expect(ServiceError.unauthorizedWithHint(null).code).to.equal(ServiceErrorCode.UnAuthorized);
  });

  it("leads with the API's own message when there is one", () => {
    expect(messageFor('Your auth key has expired.')).to.match(/^Your auth key has expired\. /);
  });

  it('falls back to a generic reason when the API gives none', () => {
    expect(messageFor(null)).to.match(/^Authorization has been denied for this request\. /);
  });

  // Every 401 from every command prints this, so it has to read as a whole sentence.
  it('names both ways to log in, and ends the sentence', () => {
    expect(messageFor(null)).to.contain(
      'Please run apimatic auth login to log in via browser, ' +
        'or apimatic auth login --auth-key={api-key} to log in with an auth key.'
    );
  });

  // A self-hosted engine has no browser login, so the hint must not send the user there.
  it('names only the license token against a self-hosted engine', () => {
    engineUrl.set('http://engine.internal:8080');

    expect(messageFor(null)).to.equal(
      'Authorization has been denied for this request. ' +
        'Please run apimatic auth login --auth-key={license-token} to log in with your license token.'
    );
  });
});

describe('ServiceError.refusedKey', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');
  const message = (): string => stripVTControlCharacters(ServiceError.refusedKey().errorMessage);

  it('says the API key was refused, and how to log in again', () => {
    expect(message()).to.equal(
      'Invalid API key provided. Please run apimatic auth login to log in via browser, ' +
        'or apimatic auth login --auth-key={api-key} to log in with an auth key.'
    );
  });

  it('says the license token was refused against a self-hosted engine', () => {
    engineUrl.set('http://engine.internal:8080');

    expect(message()).to.equal(
      'Invalid license token provided. ' +
        'Please run apimatic auth login --auth-key={license-token} to log in with your license token.'
    );
  });
});

describe('ServiceError.unrecognizedProfile', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');

  it('is the general invalid response on the APIMatic platform', () => {
    expect(ServiceError.unrecognizedProfile()).to.equal(ServiceError.InvalidResponse);
  });

  // The address is the user's own to get wrong, so the message sends them to it and not to support.
  it('points at the address against a self-hosted engine', () => {
    engineUrl.set('http://engine.internal:8080');

    const error = ServiceError.unrecognizedProfile();

    expect(error.code).to.equal(ServiceErrorCode.InvalidResponse);
    expect(error.errorMessage).to.equal(
      'The address in APIMATIC_ENGINE_URL did not answer like a self-hosted engine. ' +
        "Check that it is your engine's address."
    );
  });
});
