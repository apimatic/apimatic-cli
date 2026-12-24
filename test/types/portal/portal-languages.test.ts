import { expect } from 'chai';
import { ApimaticConfigDocument } from '../../../src/types/apimatic-config/document';
import { PortalLanguages } from '../../../src/types/portal/portal-languages';
import { Language } from '../../../src/types/sdk/generate';

describe('PortalLanguages', () => {
  /** The block and its findings as the portal path reads them from a whole file. */
  const read = (file: object) => {
    const document = ApimaticConfigDocument.parse(JSON.stringify(file))._unsafeUnwrap();
    return PortalLanguages.fromBlock(document.languages(), document.findingsFor('languages'));
  };

  it('names no SDK when the block is left out, which builds a portal without SDKs', () => {
    expect(read({ portal: {} })._unsafeUnwrap().listed()).to.be.empty;
  });

  it('refuses an empty block, and says how to fill it or leave it out', () => {
    expect(read({ languages: {} })._unsafeUnwrapErr()).to.deep.equal([
      `'languages' names no SDK language. Add one, for example "languages": { "typescript": {} }, ` +
        `or remove 'languages' to build a portal without SDKs.`
    ]);
  });

  it('counts a language that is wanted but not yet published', () => {
    const languages = read({ languages: { typescript: {} } })._unsafeUnwrap();

    expect(languages.listed().map((sdk) => sdk.language)).to.deep.equal([Language.TYPESCRIPT]);
  });

  it('counts published and unpublished languages alike, in the order written', () => {
    const languages = read({
      languages: {
        python: { publishing: { package: { version: '1.0.0' }, packageConfiguration: { name: 'calc' } } },
        csharp: {},
        typescript: { publishing: { source: { repositoryUrl: 'https://github.com/acme/calc-ts' } } }
      }
    })._unsafeUnwrap();

    expect(languages.listed().map((sdk) => sdk.language)).to.deep.equal([
      Language.PYTHON,
      Language.CSHARP,
      Language.TYPESCRIPT
    ]);
  });

  it("keeps what each language's publishing record says", () => {
    const [python, csharp] = read({
      languages: {
        python: {
          publishing: {
            source: { repositoryUrl: 'https://github.com/acme/calc-py' },
            package: { version: '1.0.0' },
            packageConfiguration: { name: 'calc' }
          }
        },
        csharp: {}
      }
    })
      ._unsafeUnwrap()
      .listed();

    expect(`${python.sourceRepository()}`).to.equal('https://github.com/acme/calc-py');
    expect(python.publishedPackage()?.name).to.equal('calc');
    expect(csharp.sourceRepository()).to.be.null;
    expect(csharp.publishedPackage()).to.be.null;
  });

  // Only five languages can be generated for today; the rest are named as coming, not as typos.
  it('refuses a language that is not available yet, naming the ones that are', () => {
    expect(read({ languages: { typescript: {}, ruby: {}, go: {} } })._unsafeUnwrapErr()).to.deep.equal([
      "'languages.ruby' is not available yet; the portal supports 'csharp', 'typescript', 'python', 'java' and 'php' today.",
      "'languages.go' is not available yet; the portal supports 'csharp', 'typescript', 'python', 'java' and 'php' today."
    ]);
  });

  it('refuses a key that is no SDK language, naming the ones it could be', () => {
    expect(read({ languages: { typescipt: {} } })._unsafeUnwrapErr()).to.deep.equal([
      "'languages.typescipt' is not an SDK language; name one of 'csharp', 'typescript', 'python', 'java' or 'php'."
    ]);
  });

  // The document's own shape checks already say what is wrong, so nothing is added to them.
  it('reports a block or an entry of the wrong shape as the document found it', () => {
    expect(read({ languages: 'typescript' })._unsafeUnwrapErr()).to.deep.equal(["'languages' is not a JSON object."]);
    expect(read({ languages: { csharp: 'yes', python: { publishing: 1 } } })._unsafeUnwrapErr()).to.deep.equal([
      "'languages.csharp' is not a JSON object.",
      "'languages.python.publishing' is not a JSON object."
    ]);
  });
});
