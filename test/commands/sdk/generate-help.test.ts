import { expect } from 'chai';
import SdkGenerate from '../../../src/commands/sdk/generate.js';

describe('sdk generate --help', () => {
  it('names the languages available now and the ones coming soon', () => {
    expect(SdkGenerate.description).to.contain(
      'C#, TypeScript, Python, Java and PHP are available; Ruby and Go are coming soon.'
    );
  });
});
