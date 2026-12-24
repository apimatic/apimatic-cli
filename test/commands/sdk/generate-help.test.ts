import { expect } from 'chai';
import SdkGenerate from '../../../src/commands/sdk/generate.js';

describe('sdk generate --help', () => {
  it('names the languages available now and the ones coming soon', () => {
    expect(SdkGenerate.description).to.contain(
      'C#, TypeScript, Python and Java are available; Ruby, Go and PHP are coming soon.'
    );
  });
});
