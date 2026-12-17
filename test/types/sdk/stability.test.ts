import { expect } from 'chai';
import {
  AVAILABLE_LANGUAGES,
  defaultStability,
  Language,
  languageChoiceLabel,
  Stability,
  stabilityLevelsFor
} from '../../../src/types/sdk/generate';
import { StabilityChoice } from '../../../src/types/sdk/stability-choice';

// The flag's own default is one string for every language. What a language actually offers is
// what an unasked run has to send, or the service refuses a request the caller did nothing to
// shape: the first level a language offers is what it sends.
describe('the stability a language offers', () => {
  const OFFERED: Readonly<Record<string, readonly Stability[]>> = {
    [Language.CSHARP]: [Stability.STABLE, Stability.BETA],
    [Language.TYPESCRIPT]: [Stability.STABLE, Stability.BETA],
    [Language.PYTHON]: [Stability.STABLE, Stability.BETA],
    [Language.JAVA]: [Stability.BETA],
    [Language.PHP]: [Stability.BETA]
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
    for (const language of [Language.JAVA, Language.PHP]) {
      expect(defaultStability(language), language).to.equal(Stability.BETA);
    }
  });

  // A language with no table entry is not generatable at all, so the fallback only has to be a
  // level the service knows rather than the right one.
  it('falls back to stable for a language with no table entry', () => {
    expect(defaultStability(Language.RUBY)).to.equal(Stability.STABLE);
  });
});

// A portal or plugin build sends no level, so a language with no stable generator is built at beta
// whatever the caller does, and the checklist says so.
describe('a language checklist', () => {
  it('names a beta-only language as beta, and the rest by their names alone', () => {
    expect(languageChoiceLabel(Language.JAVA)).to.equal('Java (beta)');
    expect(languageChoiceLabel(Language.PHP)).to.equal('PHP (beta)');
    expect([Language.CSHARP, Language.TYPESCRIPT, Language.PYTHON].map(languageChoiceLabel)).to.deep.equal([
      'C#',
      'TypeScript',
      'Python'
    ]);
  });
});

// The publishing summary names the level only when the run had a choice to make.
describe('the stability a guided run chose', () => {
  it('counts an answered level as chosen when the language offers more than one', () => {
    const choice = StabilityChoice.fromAnswer(Language.CSHARP, Stability.BETA);

    expect(choice.chosenLevel()).to.equal(Stability.BETA);
    expect(choice.stabilityLevel()).to.equal(Stability.BETA);
  });

  it('does not count the level of a language with no choice to make', () => {
    const choice = StabilityChoice.fromAnswer(Language.JAVA, Stability.BETA);

    expect(choice.chosenLevel()).to.be.undefined;
    expect(choice.stabilityLevel()).to.equal(Stability.BETA);
  });
});
