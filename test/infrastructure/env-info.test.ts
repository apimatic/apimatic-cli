import { expect } from 'chai';
import { envInfo } from '../../src/infrastructure/env-info.js';

describe('envInfo with a self-hosted engine', () => {
  const baseUrl = process.env.APIMATIC_BASE_URL;

  afterEach(() => {
    delete process.env.APIMATIC_ENGINE_URL;
    if (baseUrl === undefined) {
      delete process.env.APIMATIC_BASE_URL;
    } else {
      process.env.APIMATIC_BASE_URL = baseUrl;
    }
  });

  it('has no engine URL until APIMATIC_ENGINE_URL is set', () => {
    expect(envInfo.selfHostedEngineUrl()).to.be.undefined;
  });

  it('treats an empty APIMATIC_ENGINE_URL as unset', () => {
    process.env.APIMATIC_ENGINE_URL = '';

    expect(envInfo.selfHostedEngineUrl()).to.be.undefined;
  });

  it('sends API requests to the engine', () => {
    process.env.APIMATIC_ENGINE_URL = 'http://engine.internal:8080';

    expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080');
  });

  // A request path starts with a slash, so a trailing one would double it.
  it('drops trailing slashes from the engine URL', () => {
    process.env.APIMATIC_ENGINE_URL = 'http://engine.internal:8080/codegen//';

    expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080/codegen');
  });

  it('prefers the engine over APIMATIC_BASE_URL', () => {
    process.env.APIMATIC_BASE_URL =
      'https://api.example.test;https://auth.example.test;https://publishing.example.test';
    process.env.APIMATIC_ENGINE_URL = 'http://engine.internal:8080';

    expect(envInfo.getBaseUrl()).to.equal('http://engine.internal:8080');
  });
});
