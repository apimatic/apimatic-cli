import { expect } from 'chai';
import {
  AVAILABLE_LANGUAGES,
  defaultStability,
  Language,
  Stability,
  stabilityLevelsFor
} from '../../../src/types/sdk/generate';

// The flag's own default is one string for every language. What a language actually offers is
// what an unasked run has to send, or the service refuses a request the caller did nothing to
// shape: the first level a language offers is what it sends.
describe('the stability a language offers', () => {
  const OFFERED: Readonly<Record<string, readonly Stability[]>> = {
    [Language.CSHARP]: [Stability.STABLE, Stability.BETA],
    [Language.TYPESCRIPT]: [Stability.STABLE, Stability.BETA],
    [Language.PYTHON]: [Stability.STABLE, Stability.BETA],
    [Language.JAVA]: [Stability.BETA]
  };

  it('offers each language the levels v4 renders it at', () => {
    expect(Object.keys(OFFERED)).to.have.members([...AVAILABLE_LANGUAGES]);
    for (const language of AVAILABLE_LANGUAGES) {
      expect([...stabilityLevelsFor(language)], language).to.deep.equal(OFFERED[language]);
    }
  });

  it('defaults to stable where a language offers it, which is the level a caller who says nothing means', () => {
    for (const language of [Language.CSHARP, Language.TYPESCRIPT, Language.PYTHON]) {
      expect(defaultStability(language), language).to.equal(Stability.STABLE);
    }
  });

  // The service refuses stable for a language v4 renders only at beta.
  it('defaults a beta-only language to beta', () => {
    expect(defaultStability(Language.JAVA)).to.equal(Stability.BETA);
  });

  // A language with no table entry is not generatable at all, so the fallback only has to be a
  // level the service knows rather than the right one.
  it('falls back to stable for a language with no table entry', () => {
    expect(defaultStability(Language.RUBY)).to.equal(Stability.STABLE);
  });
});
