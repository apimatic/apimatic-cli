import { expect } from 'chai';
import { Language } from '../../../src/types/sdk/generate';
import { TestsChoice } from '../../../src/types/sdk/tests-choice';

describe('the tests project a run generates', () => {
  it('generates the tests project when asked for a language that has one', () => {
    const choice = TestsChoice.for(Language.CSHARP, true);

    expect(choice.generated()).to.be.true;
    expect(choice.unavailable()).to.be.false;
  });

  it('generates nothing extra when not asked, for a language that has tests', () => {
    const choice = TestsChoice.for(Language.CSHARP, false);

    expect(choice.generated()).to.be.false;
    expect(choice.unavailable()).to.be.false;
  });

  // Neither the generator nor the publishing summary may promise tests the language does not have.
  it('generates the SDK alone, and says tests are unavailable, when asked for a language without them', () => {
    const choice = TestsChoice.for(Language.PYTHON, true);

    expect(choice.generated()).to.be.false;
    expect(choice.unavailable()).to.be.true;
  });

  it('has nothing to say when not asked, for a language without tests', () => {
    const choice = TestsChoice.for(Language.PYTHON, false);

    expect(choice.generated()).to.be.false;
    expect(choice.unavailable()).to.be.false;
  });
});
