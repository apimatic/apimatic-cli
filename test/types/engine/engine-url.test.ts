import { expect } from 'chai';
import { EngineUrl } from '../../../src/types/engine/engine-url.js';

describe('EngineUrl', () => {
  const outcomeOf = (setting: string | undefined): string =>
    EngineUrl.fromSetting(setting).match({
      none: () => 'none',
      unusable: () => 'unusable',
      url: (address) => `url ${address}`
    });

  it('points at no engine when the setting is unset', () => {
    expect(outcomeOf(undefined)).to.equal('none');
    expect(EngineUrl.fromSetting(undefined).isSelfHosted()).to.be.false;
  });

  // A pipeline passes a variable it has no value for as blank; an env file may write that as an empty pair of quotes.
  for (const blank of ['', '  ', '""', "''", "' '"]) {
    it(`treats a setting of '${blank}' as unset`, () => {
      expect(outcomeOf(blank)).to.equal('none');
      expect(EngineUrl.fromSetting(blank).isSelfHosted()).to.be.false;
    });
  }

  it('is the engine the setting names', () => {
    expect(outcomeOf('http://engine.internal:8080')).to.equal('url http://engine.internal:8080/');
    expect(EngineUrl.fromSetting('http://engine.internal:8080').isSelfHosted()).to.be.true;
  });

  it('keeps a path the engine is served under', () => {
    expect(outcomeOf('https://tools.internal/generation')).to.equal('url https://tools.internal/generation');
  });

  // The API client calls a URL only when it starts with a lower-case scheme and `//`.
  for (const typed of ['HTTP://Engine.Internal:8080', 'http:/engine.internal:8080', 'http:engine.internal:8080']) {
    it(`reads '${typed}' as the URL it stands for`, () => {
      expect(outcomeOf(typed)).to.equal('url http://engine.internal:8080/');
    });
  }

  it('reads a doubled slash in the path as one', () => {
    expect(outcomeOf('http://engine.internal:8080//tools///generation/')).to.equal(
      'url http://engine.internal:8080/tools/generation/'
    );
  });

  it('leaves a query string out', () => {
    expect(outcomeOf('http://engine.internal:8080/?debug=1')).to.equal('url http://engine.internal:8080/');
  });

  // `set NAME=value && command` in cmd.exe stores the space before `&&` in the value.
  it('ignores spaces around the setting', () => {
    expect(outcomeOf(' http://engine.internal:8080 ')).to.equal('url http://engine.internal:8080/');
  });

  // `set NAME="value"` in cmd.exe and a Docker env file both store the quotes in the value.
  for (const quoted of ['"http://engine.internal:8080"', "'http://engine.internal:8080'"]) {
    it(`ignores the quotes around a setting of '${quoted}'`, () => {
      expect(outcomeOf(quoted)).to.equal('url http://engine.internal:8080/');
    });
  }

  for (const unusable of [
    'engine.internal:8080',
    'ftp://engine.internal',
    '/',
    'https://',
    'http://engine.internal:99999',
    '"http://engine.internal:8080',
    'user:secret@engine.internal:8080',
    // Refused rather than called without the username or password the value holds.
    'http://user:secret@engine.internal:8080',
    'http://user@engine.internal:8080',
    'http://:secret@engine.internal:8080'
  ]) {
    it(`is self-hosted with no usable address when the setting is '${unusable}'`, () => {
      expect(outcomeOf(unusable)).to.equal('unusable');
      expect(EngineUrl.fromSetting(unusable).isSelfHosted()).to.be.true;
    });
  }
});
