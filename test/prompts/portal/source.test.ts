import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { PortalServePrompts } from '../../../src/prompts/portal/serve.js';
import {
  reportContentNotices,
  reportHtmlNotices,
  reportLeftOutSpecs,
  reportNoTabsListed,
  reportShadowedFiles,
  reportSharedTabNames,
  reportSourceProblem,
  reportUnmergedSpecs,
  reportUnseenHomeTitle
} from '../../../src/prompts/portal/source.js';
import { ContentNotices } from '../../../src/types/portal/content-notices.js';
import { ContentProblem, UnbuildableName, UnreadableSpecReason } from '../../../src/types/portal/portal-source.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { FileName } from '../../../src/types/file/fileName.js';
import { FilePath } from '../../../src/types/file/filePath.js';
import { PLUGIN_SECTION, SDK_SECTION } from '../../../src/types/portal/generated-pages.js';
import { OAUTH_CALLBACK } from '../../../src/types/portal/content-tree.js';

describe('reportSourceProblem', () => {
  const source = new DirectoryPath('project').join('src');
  let error: sinon.SinonStub;
  let message: sinon.SinonStub;

  // Without its colours, which picocolors adds on Windows and in CI whatever the terminal.
  const printed = () =>
    [...error.getCalls(), ...message.getCalls()]
      .map((call) => stripVTControlCharacters(String(call.args[0])))
      .join('\n');

  const SEE_THE_DOCS =
    'See https://docs.apimatic.io/v4/generate-developer-portals/custom-header-and-footer/#errors-and-warnings';

  /** A source refused for these problems in `content/`. */
  const reportContent = (...problems: ContentProblem[]) =>
    reportSourceProblem({ kind: 'invalidContent', problems }, source);

  beforeEach(() => {
    error = sinon.stub(log, 'error');
    message = sinon.stub(log, 'message');
    sinon.stub(log, 'warn');
  });

  afterEach(() => {
    sinon.restore();
  });

  // Quickstart refuses a directory that is not empty, which a running preview's is.
  it('does not point at quickstart for a file removed while the preview runs', () => {
    new PortalServePrompts().configRejected({ kind: 'missingConfig' }, source);
    new PortalServePrompts().configRejected(
      { kind: 'invalidConfig', errors: ["'portal' is required."], missingPortal: true },
      source
    );

    expect(printed()).to.not.contain('quickstart');
  });

  it('says why each header or footer file cannot be shown, one line each, and what to do', () => {
    const components = source.join('components');
    const footer = new FilePath(components, new FileName('footer.html'));
    const header = new FilePath(components, new FileName('header.html'));
    reportSourceProblem(
      {
        kind: 'invalidHtml',
        stylesheets: [],
        problems: [
          { kind: 'empty', file: footer, settings: ['portal.brand.footer'] },
          { kind: 'notUtf8', file: header, settings: ['portal.brand.header'] },
          {
            kind: 'unreadable',
            file: footer,
            settings: ['portal.brand.footer'],
            reason: "EBUSY: resource busy, open 'x'"
          }
        ]
      },
      source
    );

    expect(error.callCount).to.equal(3);
    expect(printed().split('\n')).to.deep.equal([
      "'components/footer.html' is empty. Add HTML to it, or remove 'portal.brand.footer'.",
      "'components/footer.html' could not be read: EBUSY: resource busy, open 'x'.",
      "'components/header.html' is not UTF-8. Save it as UTF-8.",
      SEE_THE_DOCS
    ]);
  });

  it('lists each refused tag or attribute under its file, a line each with what to do', () => {
    const header = new FilePath(source.join('components'), new FileName('header.html'));
    const settings = ['portal.brand.header'];
    reportSourceProblem(
      {
        kind: 'invalidHtml',
        stylesheets: [],
        problems: [
          { kind: 'pageTag', line: 1, tag: 'html', file: header, settings },
          { kind: 'eventAttribute', line: 7, attribute: 'onclick', file: header, settings },
          { kind: 'javascriptAddress', line: 9, attribute: 'href', file: header, settings },
          { kind: 'srcdoc', line: 10, file: header, settings },
          { kind: 'script', line: 12, loadsFile: false, file: header, settings },
          { kind: 'script', line: 13, loadsFile: true, file: header, settings },
          { kind: 'plaintext', line: 14, file: header, settings }
        ]
      },
      source
    );

    expect(error.callCount).to.equal(1);
    expect(message.callCount).to.equal(1);
    expect(printed().split('\n')).to.deep.equal([
      "'components/header.html'",
      "  line 1: '<html>' is not allowed.",
      "  line 7: 'onclick' is not allowed. Put the code in a separate script file.",
      "  line 9: 'javascript:' links are not allowed. Put the code in a separate script file.",
      "  line 10: 'srcdoc' is not allowed. Use 'src' instead.",
      "  line 12: '<script>' is not allowed. Put the code in a separate script file.",
      "  line 13: '<script>' is not allowed. List it in 'portal.scripts'.",
      "  line 14: '<plaintext>' is not allowed. Use '<pre>' instead.",
      SEE_THE_DOCS
    ]);
  });

  it("lists CSS that cannot be read under the file or stylesheet it is in, with postcss's reason", () => {
    const footer = new FilePath(source.join('components'), new FileName('footer.html'));
    const css = source.join('static').join('css');
    const site = new FilePath(css, new FileName('site.css'));
    const nav = new FilePath(css, new FileName('nav.css'));
    const settings = ['portal.brand.footer'];
    reportSourceProblem(
      {
        kind: 'invalidHtml',
        stylesheets: [site, nav],
        problems: [
          { kind: 'unreadableCss', line: 6, reason: 'Missed semicolon', file: footer, settings },
          { kind: 'unreadableCss', line: 2, reason: 'Unclosed block', file: site, settings },
          { kind: 'unreadableStylesheet', reason: 'EACCES: permission denied', file: nav, settings }
        ]
      },
      source
    );

    expect(printed().split('\n')).to.deep.equal([
      "'components/footer.html'",
      '  line 6: CSS error: Missed semicolon.',
      "'static/css/site.css'",
      '  line 2: CSS error: Unclosed block.',
      "'static/css/nav.css' could not be read: EACCES: permission denied.",
      SEE_THE_DOCS
    ]);
  });

  it('says which address is invalid, and how to write one once', () => {
    const header = new FilePath(source.join('components'), new FileName('header.html'));
    const settings = ['portal.brand.header'];
    reportSourceProblem(
      {
        kind: 'invalidHtml',
        stylesheets: [],
        problems: [
          { kind: 'relativeAddress', line: 9, address: 'pricing.html', file: header, settings },
          { kind: 'relativeAddress', line: 10, address: 'www.acme.com/contact', file: header, settings }
        ]
      },
      source
    );

    expect(printed().split('\n')).to.deep.equal([
      "'components/header.html'",
      "  line 9: 'pricing.html' is an invalid address.",
      "  line 10: 'www.acme.com/contact' is an invalid address.",
      "Hint: start with 'https://' for another site, or '/' for a page or file of this portal.",
      SEE_THE_DOCS
    ]);
  });

  // One sentence for a file an address loads and the build cannot find, in a page and in a header alike.
  it('says of a file a header loads and static/ does not hold what it says of an image a page shows', () => {
    const header = new FilePath(source.join('components'), new FileName('header.html'));
    const images = source.join('static').join('images');
    const settings = ['portal.brand.header'];
    reportSourceProblem(
      {
        kind: 'invalidHtml',
        stylesheets: [],
        problems: [
          {
            kind: 'missingFile',
            line: 2,
            address: '/images/none.png',
            missing: new FilePath(images, new FileName('none.png')),
            file: header,
            settings
          },
          {
            kind: 'missingFile',
            line: 3,
            address: '/images/Logo.png',
            missing: new FilePath(images, new FileName('Logo.png')),
            file: header,
            settings
          }
        ]
      },
      source
    );

    expect(printed().split('\n')).to.deep.equal([
      "'components/header.html'",
      "  line 2: '/images/none.png' was not found.",
      "  line 3: '/images/Logo.png' was not found.",
      // Once for all of them, as for a logo or a page image the build cannot find.
      'Hint: file names are case-sensitive.',
      SEE_THE_DOCS
    ]);
  });

  // The source reads a file both settings name once, so it names both where a sentence names the setting.
  it('names both settings of a file shown as the header and the footer', () => {
    const part = new FilePath(source.join('components'), new FileName('part.html'));
    const settings = ['portal.brand.header', 'portal.brand.footer'];
    reportSourceProblem(
      {
        kind: 'invalidHtml',
        stylesheets: [],
        problems: [
          { kind: 'empty', file: part, settings },
          { kind: 'unreadable', file: part, settings, reason: 'EACCES' }
        ]
      },
      source
    );

    expect(printed().split('\n')).to.deep.equal([
      "'components/part.html' is empty. Add HTML to it, or remove 'portal.brand.header' and 'portal.brand.footer'.",
      "'components/part.html' could not be read: EACCES.",
      SEE_THE_DOCS
    ]);
  });

  it('says a file a setting names was not found, and that case matters', () => {
    reportSourceProblem(
      {
        kind: 'missingStaticFiles',
        files: [
          new FilePath(source.join('static'), new FileName('favicon.ico')),
          new FilePath(source.join('components'), new FileName('header.html'))
        ]
      },
      source
    );

    expect(printed().split('\n')).to.deep.equal([
      "'static/favicon.ico' was not found.",
      "'components/header.html' was not found.",
      'Hint: file names are case-sensitive.'
    ]);
  });

  describe('images the build cannot find', () => {
    const content = source.join('content');
    const images = source.join('static').join('images');
    const page = new FilePath(content, new FileName('index.md'));

    it('lists each under its page by line, then where images are read from, and that case matters', () => {
      const guide = new FilePath(content.join('guides'), new FileName('intro.md'));
      reportContent({
        kind: 'missingImages',
        images: [
          { file: page, line: 4, address: '/images/Logo.png', missing: new FilePath(images, new FileName('Logo.png')) },
          {
            file: page,
            line: 6,
            address: './missing.png',
            missing: new FilePath(content, new FileName('missing.png'))
          },
          { file: page, line: 8, address: '../secret.png', missing: null },
          { file: guide, line: 3, address: '/images/gone.png', missing: new FilePath(images, new FileName('gone.png')) }
        ]
      });

      expect(printed().split('\n')).to.deep.equal([
        "'content/index.md'",
        "  line 4: '/images/Logo.png' was not found.",
        "  line 6: './missing.png' was not found.",
        "  line 8: '../secret.png' is an invalid image path.",
        "'content/guides/intro.md'",
        "  line 3: '/images/gone.png' was not found.",
        "Hint: a path starting with '/' is read from 'src/static', any other from the page's folder. File names " +
          'are case-sensitive.'
      ]);
    });

    it('says nothing of case for an image the build never looks for', () => {
      reportContent({
        kind: 'missingImages',
        images: [{ file: page, line: 8, address: '../secret.png', missing: null }]
      });

      expect(printed()).to.contain('is an invalid image path');
      expect(printed()).to.not.contain('case-sensitive');
    });
  });

  describe('a spec directory the portal reads no document from', () => {
    const spec = source.join('spec');
    const conversion = (format: string | null, others = 0) => ({
      file: new FilePath(spec, new FileName('petstore.json')),
      format,
      converted: new FilePath(spec.join('transformations'), new FileName('petstore_OpenApi3Yaml.yaml')),
      others
    });

    // The command alone wrote into a folder the portal does not read, which left the user stuck.
    it('gives the whole conversion: the command for the document, and the file to move up', () => {
      reportSourceProblem({ kind: 'noOpenApiSpec', conversion: conversion('Swagger 2.0') }, source);

      expect(printed()).to.contain("'petstore.json' is Swagger 2.0.");
      expect(printed()).to.contain(
        'apimatic api transform --format=openapi3yaml --file=./project/src/spec/petstore.json ' +
          '--destination=./project/src/spec'
      );
      expect(printed()).to.contain("then move './project/src/spec/transformations/petstore_OpenApi3Yaml.yaml' up into");
      // Left beside its conversion, the original would be a second definition of the API.
      expect(printed()).to.contain(", in place of 'petstore.json'.");
      expect(printed()).to.not.contain('the same way');
    });

    it('hedges for a document that says nothing of its format, and counts the others', () => {
      reportSourceProblem({ kind: 'noOpenApiSpec', conversion: conversion(null, 2) }, source);

      expect(printed()).to.contain("If 'petstore.json' is an API definition in another format, convert it with:");
      expect(printed()).to.contain('Convert the other 2 documents the same way.');
    });

    // A folder to an API is the layout merging needs, so the message cannot only say to undo it.
    it('says a document in a folder of it is not read, and both ways to have it read', () => {
      reportSourceProblem({ kind: 'emptySpecDirectory', folders: [spec.join('alpha'), spec.join('beta')] }, source);

      expect(printed()).to.contain('has no API definition.');
      expect(printed()).to.contain(
        "A document in a folder inside it, such as 'alpha' and 'beta', is not read. Move it up, or to keep one " +
          "API to a folder, set 'MergeConfiguration.MergeApis' to true in an 'APIMATIC-META.json' beside the folders."
      );
    });

    it('names the folder a conversion is for, and moves the result up into that folder', () => {
      const folder = spec.join('orders');
      reportSourceProblem(
        {
          kind: 'noOpenApiSpec',
          conversion: {
            file: new FilePath(folder, new FileName('orders.json')),
            format: 'Swagger 2.0',
            converted: new FilePath(folder.join('transformations'), new FileName('orders_OpenApi3Yaml.yaml')),
            others: 0
          }
        },
        source
      );

      expect(printed()).to.contain(`No OpenAPI 3.x document found in '${folder}'.`);
      expect(printed()).to.contain('--destination=./project/src/spec/orders');
      expect(printed()).to.contain(`up into '${folder}', in place of 'orders.json'.`);
      expect(printed()).to.not.contain('only folder read');
    });

    it('names a document it cannot read by its folder', () => {
      const file = new FilePath(spec.join('orders'), new FileName('openapi.yaml'));
      reportSourceProblem({ kind: 'unreadableSpec', file, referencedBy: null, reason: { kind: 'empty' } }, source);

      expect(printed()).to.equal("'spec/orders/openapi.yaml' could not be read: it is empty.");
    });

    it('names a metadata file it cannot read, which is JSON only', () => {
      reportSourceProblem(
        { kind: 'unreadableMetadata', file: new FilePath(spec, new FileName('APIMATIC-META.json')) },
        source
      );

      expect(printed()).to.equal("'spec/APIMATIC-META.json' could not be read as JSON.");
    });
  });

  describe('folders a metadata file merges that hold nothing to read', () => {
    const spec = source.join('spec');
    const metadata = new FilePath(spec, new FileName('APIMATIC-META.json'));

    it('names an empty folder, and the two ways to put it right', () => {
      reportSourceProblem({ kind: 'emptyMergedFolders', metadata, folders: [spec.join('orders')] }, source);

      expect(printed().split('\n')).to.deep.equal([
        "'spec/APIMATIC-META.json' merges './spec/orders', which holds no API definition.",
        'Add its OpenAPI 3.x document to the top of the folder, or list only the folders to merge in ' +
          "'MergeOrderOfDirectories'."
      ]);
    });

    it('lists several empty folders as a sentence would', () => {
      reportSourceProblem(
        { kind: 'emptyMergedFolders', metadata, folders: [spec.join('orders'), spec.join('apis', 'items')] },
        source
      );

      expect(printed().split('\n')).to.deep.equal([
        "'spec/APIMATIC-META.json' merges './spec/orders' and './spec/apis/items', which hold no API definition.",
        "Add each one's OpenAPI 3.x document to the top of its folder, or list only the folders to merge in " +
          "'MergeOrderOfDirectories'."
      ]);
    });

    // A folder outside `spec/`, or spelt in another case, may well hold a document; the platform still finds none.
    it('names each folder the platform would not find by its path, and how folders are named', () => {
      reportSourceProblem(
        { kind: 'missingMergedFolders', metadata, folders: [spec.join('Orders'), source.join('content'), spec] },
        source
      );

      expect(printed().split('\n')).to.deep.equal([
        `'spec/APIMATIC-META.json' merges './spec/Orders', './content' and './spec', which are not folders inside ` +
          `'${spec}'.`,
        "Name each folder in 'MergeOrderOfDirectories' by its path from the file, spelt as on disk, case included."
      ]);
    });

    it('speaks of one folder the platform would not find when there is one', () => {
      reportSourceProblem({ kind: 'missingMergedFolders', metadata, folders: [spec.join('orderz')] }, source);

      expect(printed()).to.contain("merges './spec/orderz', which is not a folder inside");
    });

    it('names each definition of a merged folder that holds more than one, and where to move the others', () => {
      const orders = spec.join('orders');
      reportSourceProblem(
        {
          kind: 'severalSpecsInFolder',
          folder: orders,
          files: [
            new FilePath(orders, new FileName('components.json')),
            new FilePath(orders, new FileName('orders.json'))
          ]
        },
        source
      );

      expect(printed().split('\n')).to.deep.equal([
        "'spec/orders/components.json' and 'spec/orders/orders.json' are each an API definition, but a folder " +
          "that 'APIMATIC-META.json' merges holds one at its top, and the SDKs are built from one of them only.",
        'Keep the definition there and move each of the others: shared parts into a folder inside it, such as ' +
          "'./spec/orders/shared', and another API into a folder of its own, adding the new folders to " +
          "'MergeOrderOfDirectories' when the file lists folders."
      ]);
    });

    it('says so when the file merges and there is no folder at all', () => {
      reportSourceProblem({ kind: 'noFoldersToMerge', metadata }, source);

      expect(printed().split('\n')).to.deep.equal([
        `'spec/APIMATIC-META.json' merges the folders of '${spec}', which has none.`,
        "Put each API definition in a folder of its own there, or turn off 'MergeApis' in the file."
      ]);
    });
  });

  describe('a file a specification is read from', () => {
    const spec = source.join('spec');
    const api = new FilePath(spec, new FileName('api.yaml'));
    const pet = new FilePath(spec.join('schemas'), new FileName('Pet.json'));

    it('names a document it cannot read, and why, in the words of the parser that refused it', () => {
      const message =
        'Flow sequence in block collection must be sufficiently indented and end with a ] at line 3, column 1';

      reportSourceProblem(
        { kind: 'unreadableSpec', file: api, referencedBy: null, reason: { kind: 'invalid', message } },
        source
      );

      expect(printed()).to.equal(`'spec/api.yaml' could not be read: ${message}.`);
    });

    it('names the file that refers to one it cannot read', () => {
      const message = "Expected ',' or '}' after property value in JSON at position 13 (line 3 column 3)";

      reportSourceProblem(
        { kind: 'unreadableSpec', file: pet, referencedBy: api, reason: { kind: 'invalid', message } },
        source
      );

      expect(printed()).to.equal(
        `'spec/schemas/Pet.json', which 'spec/api.yaml' refers to, could not be read: ${message}.`
      );
    });

    const reasons: [UnreadableSpecReason, string][] = [
      [{ kind: 'empty' }, 'it is empty'],
      [{ kind: 'noValue' }, 'it holds no value'],
      [{ kind: 'noKey' }, 'it is not JSON, and the portal reads YAML only when it holds a key'],
      [{ kind: 'gone' }, 'it is no longer there'],
      [{ kind: 'folder' }, 'it is a folder'],
      [{ kind: 'unopened', message: 'EACCES: permission denied' }, 'EACCES: permission denied']
    ];

    reasons.forEach(([reason, said]) => {
      it(`says why a file could not be read, when it is ${reason.kind}`, () => {
        reportSourceProblem({ kind: 'unreadableSpec', file: api, referencedBy: null, reason }, source);

        expect(printed()).to.equal(`'spec/api.yaml' could not be read: ${said}.`);
      });
    });

    it('names a file referred to that is not there, where a reference is resolved from, and that case matters', () => {
      reportSourceProblem({ kind: 'missingSpecReference', missing: pet, referencedBy: api }, source);

      expect(printed()).to.equal(
        "'spec/api.yaml' refers to 'spec/schemas/Pet.json', which was not found.\n" +
          "Hint: a '$ref' is read from the folder of the file it is in. File names are case-sensitive."
      );
    });

    it('names a file referred to outside src as the $ref reaches it, from the file it is written in', () => {
      const outside = new FilePath(source.join('..', 'shared'), new FileName('pet.json'));
      reportSourceProblem({ kind: 'specReferenceOutsideSource', file: outside, referencedBy: api }, source);

      expect(printed()).to.equal("'spec/api.yaml' refers to '../../shared/pet.json', which is outside 'src'.");
    });

    const PART_NAMED =
      "A '$ref' names a part of the file it is in as '#/components/schemas/Pet', and a part of another as " +
      "'./pets.yaml#/Pet'.";

    it('names the file a $ref the build cannot resolve is in, and how to name a part of a file', () => {
      reportSourceProblem({ kind: 'unresolvableSpecReference', reference: { file: api, ref: '#pet' } }, source);

      expect(printed()).to.equal(
        `'spec/api.yaml' has the '$ref' '#pet', which the portal cannot resolve.\n${PART_NAMED}`
      );
    });

    it('says a $ref is empty rather than quoting it', () => {
      reportSourceProblem({ kind: 'unresolvableSpecReference', reference: { file: pet, ref: '' } }, source);

      expect(printed()).to.equal(`'spec/schemas/Pet.json' has an empty '$ref'.\n${PART_NAMED}`);
    });
  });

  describe("a page at an address kept for the portal's own pages", () => {
    const content = source.join('content');

    it('names the page, where it would be served, and what the address is kept for', () => {
      reportContent({
        kind: 'reservedAddresses',
        pages: [
          {
            file: new FilePath(content.join('(intro)'), new FileName('sdks.md')),
            address: '/sdks',
            keptFor: { address: '/sdks', description: SDK_SECTION.description }
          }
        ]
      });

      const [heading, ...rest] = printed().split('\n');

      expect(heading).to.match(/^A page in .+ would be served where the portal puts pages of its own:$/);
      expect(rest).to.deep.equal([
        "  • 'content/(intro)/sdks.md', at '/sdks', which is kept for the SDK pages",
        'Rename or move the page.'
      ]);
    });

    it('says which section a deeper page falls under, for every page and section', () => {
      reportContent({
        kind: 'reservedAddresses',
        pages: [
          {
            file: new FilePath(content.join('sdks'), new FileName('setup.md')),
            address: '/sdks/setup',
            keptFor: { address: '/sdks', description: SDK_SECTION.description }
          },
          {
            file: new FilePath(content, new FileName('context-plugin.mdx')),
            address: '/context-plugin',
            keptFor: { address: '/context-plugin', description: PLUGIN_SECTION.description }
          }
        ]
      });

      expect(printed()).to.contain('Pages in ');
      expect(printed()).to.contain(
        "  • 'content/sdks/setup.md', at '/sdks/setup', under '/sdks', which is kept for the SDK pages"
      );
      expect(printed()).to.contain(
        "  • 'content/context-plugin.mdx', at '/context-plugin', which is kept for the context plugin page"
      );
      expect(printed()).to.contain('Rename or move each page.');
    });

    it("says a page at /oauth/callback is kept for the API playground's OAuth authorization", () => {
      reportContent({
        kind: 'reservedAddresses',
        pages: [
          {
            file: new FilePath(content.join('oauth'), new FileName('callback.md')),
            address: '/oauth/callback',
            keptFor: OAUTH_CALLBACK
          }
        ]
      });

      expect(printed()).to.contain(
        "  • 'content/oauth/callback.md', at '/oauth/callback', which is kept for the API playground's OAuth authorization"
      );
    });
  });

  it('lists each snippet no page could include, without the advice on titles', () => {
    reportContent({
      kind: 'invalidSnippets',
      errors: ['content/_snippets/note.mdx is not valid MDX: 5:7: Unexpected end of file.']
    });

    const [heading, ...rest] = printed().split('\n');

    expect(heading).to.match(/^Pages can't include these files in .+:$/);
    expect(rest).to.deep.equal(['  • content/_snippets/note.mdx is not valid MDX: 5:7: Unexpected end of file.']);
  });

  it('lists each page whose front matter the build would refuse, and shows front matter that works', () => {
    reportContent({
      kind: 'invalidFrontMatter',
      errors: [
        'content/notes.md has no front matter, which is where its title goes.',
        "content/faq.md: 'title' must not be empty."
      ]
    });

    const [heading, ...rest] = printed().split('\n');

    expect(heading).to.match(/^The front matter of pages in .+ would fail the build:$/);
    expect(rest).to.deep.equal([
      '  • content/notes.md has no front matter, which is where its title goes.',
      "  • content/faq.md: 'title' must not be empty.",
      'Start each page with front matter that gives its title, for example:',
      '---',
      'title: Getting started',
      '---'
    ]);
  });

  it('names a page named like a (group) folder, and why it cannot be served', () => {
    reportContent({
      kind: 'groupNamedPages',
      pages: [new FilePath(source.join('content'), new FileName('(intro).md'))]
    });

    expect(printed()).to.equal(
      "'content/(intro).md' is named like a '(group)' folder, which is left out of every address, so the " +
        'build cannot serve it. Rename the file.'
    );
  });

  describe('names the build cannot take', () => {
    const name = (
      relative: string,
      characters: string[],
      { isShown = true, failsIn = 'build' }: Partial<UnbuildableName> = {}
    ): UnbuildableName => ({
      path: relative.endsWith('/') ? source.join(relative) : FilePath.resolve(source, relative),
      characters,
      isShown,
      failsIn
    });
    const lines = (...names: UnbuildableName[]) => {
      reportContent({ kind: 'unbuildableNames', names });
      return printed().split('\n');
    };
    const quoted = (title: string) => ['---', `title: '${title}'`, '---'];
    const used = "and change its name wherever a 'nav.json', an '<include>' or a link uses it.";
    const renameEach = `Rename each file or folder, ${used}`;
    const keepFolderName = "To keep a folder's name in the sidebar, set it as 'title' in the folder's 'nav.json'.";

    it('lists each file and folder to rename, and how each keeps its name in the sidebar', () => {
      expect(
        lines(name('content/C#/', ['#']), name('content/100%^.md', ['%', '^']), name('content/$id.md', ['$']))
      ).to.deep.equal([
        `Names in '${source}' have characters the portal can't be built with:`,
        "  • 'content/C#': '#'",
        "  • 'content/100%^.md': '%' and '^'",
        "  • 'content/$id.md': '$' at the start",
        renameEach,
        "A page's title can still have them, in quotes:",
        ...quoted('100%^'),
        keepFolderName
      ]);
    });

    it('words one file with one character as one', () => {
      expect(lines(name('content/C# tips.md', ['#']))).to.deep.equal([
        `A name in '${source}' has a character the portal can't be built with:`,
        "  • 'content/C# tips.md': '#'",
        `Rename the file, ${used}`,
        "A page's title can still have it, in quotes:",
        ...quoted('C# tips')
      ]);
    });

    // In double quotes, YAML would read the `\b` as an escape.
    it('shows the title of the page itself, in quotes that YAML reads it as it is in', () => {
      expect(lines(name('content/$id.md', ['$']))).to.include.members(quoted('$id'));
      if (process.platform !== 'win32') {
        expect(lines(name('content/a\\b.md', ['\\']))).to.include.members(quoted('a\\b'));
      }
      expect(lines(name("content/what's C#.md", ['#']))).to.include.members(quoted("what''s C#"));
    });

    it('says of a name that fails only the preview that the portal cannot be previewed with it', () => {
      expect(lines(name('content/(100% done)/', ['%'], { failsIn: 'preview' }))[0]).to.equal(
        `A name in '${source}' has a character the portal can't be previewed with:`
      );
    });

    it('says of names that fail the build and the preview that the portal can have neither', () => {
      const inPreview = name('content/(100% done)/', ['%'], { failsIn: 'preview' });

      expect(lines(inPreview, name('content/C#.md', ['#']))[0]).to.equal(
        `Names in '${source}' have characters the portal can't be built or previewed with:`
      );
    });

    it('says nothing of a title for a page when only a folder is to be renamed', () => {
      expect(lines(name('content/C#^/', ['#', '^']))).to.deep.equal([
        `A name in '${source}' has characters the portal can't be built with:`,
        "  • 'content/C#^': '#' and '^'",
        `Rename the folder, ${used}`,
        keepFolderName
      ]);
    });

    it('says nothing of the sidebar for what it does not show', () => {
      expect(
        lines(name('content/_C#.md', ['#'], { isShown: false }), name('content/F#/', ['#'], { isShown: false })).slice(
          3
        )
      ).to.deep.equal([renameEach]);
    });
  });

  it('lists each image with a % under its page, and what to do about each kind', () => {
    const file = new FilePath(source.join('content'), new FileName('index.md'));
    reportContent({
      kind: 'percentImages',
      images: [
        { file, line: 4, address: './50%25.png', isInPath: true, failsIn: 'preview' },
        { file, line: 5, address: './50%.png', isInPath: true, failsIn: 'build' },
        { file, line: 6, address: 'https://example.com/50%.png', isInPath: false, failsIn: 'build' }
      ]
    });

    expect(printed().split('\n')).to.deep.equal([
      "'content/index.md'",
      "  line 4: './50%25.png' is a file with a '%' in its path, which apimatic portal serve can't show.",
      "  line 5: './50%.png' is a file with a '%' in its path.",
      "  line 6: 'https://example.com/50%.png' has a '%' the build can't read.",
      "Hint: rename the image or its folder without the '%', and change the address to match.",
      "Hint: write a '%' that starts no escape as '%25'. The build reads only UTF-8 escapes, such as '%C3%A9' for 'é'."
    ]);
  });

  describe('pages at the same address', () => {
    const content = source.join('content');
    const page = (directory: DirectoryPath, name: string) => new FilePath(directory, new FileName(name));

    it('names each address and its pages, and why a (group) or index page lands there', () => {
      reportContent({
        kind: 'sharedAddresses',
        addresses: [
          { key: '/guides', files: [page(content, 'guides.md'), page(content.join('guides'), 'index.md')] },
          { key: '/', files: [page(content, 'index.md'), page(content.join('(start)'), 'index.md')] }
        ]
      });

      const [heading, ...rest] = printed().split('\n');

      expect(heading).to.match(/^Pages in .+ would share addresses, but only one page can be served at each:$/);
      expect(rest).to.deep.equal([
        "  • '/guides': 'content/guides.md' and 'content/guides/index.md'",
        "  • '/': 'content/index.md' and 'content/(start)/index.md'",
        "Rename or move all but one page at each address. A page in a '(group)' folder is served as if the " +
          "folder were not there, and an 'index' page at its folder's address."
      ]);
    });

    it('speaks of one address when there is one', () => {
      reportContent({
        kind: 'sharedAddresses',
        addresses: [{ key: '/faq', files: [page(content, 'faq.md'), page(content, 'faq.mdx')] }]
      });

      expect(printed()).to.contain('would share an address, but only one page can be served at each:');
      expect(printed()).to.contain('Rename or move all but one of them.');
    });
  });

  it('reports every problem in the content, one after another', () => {
    reportContent(
      { kind: 'invalidFrontMatter', errors: ['content/notes.md has no front matter, which is where its title goes.'] },
      { kind: 'invalidNavigation', errors: ["content/nav.json: 'missing' is not a page or folder in this directory."] }
    );

    const headings = error.getCalls().map((call) => stripVTControlCharacters(String(call.args[0])));
    expect(headings).to.have.lengthOf(2);
    expect(headings[0]).to.match(/^The front matter of pages in .+ would fail the build:$/);
    expect(headings[1]).to.match(/^The page order in .+ could not be applied:$/);
    expect(printed()).to.contain("  • content/nav.json: 'missing' is not a page or folder in this directory.");
  });
});

describe('reportHtmlNotices', () => {
  const source = new DirectoryPath('project').join('src');
  const header = new FilePath(source.join('components'), new FileName('header.html'));
  let warn: sinon.SinonStub;
  let message: sinon.SinonStub;

  beforeEach(() => {
    warn = sinon.stub(log, 'warn');
    message = sinon.stub(log, 'message');
  });

  afterEach(() => {
    sinon.restore();
  });

  const printed = () =>
    [...warn.getCalls(), ...message.getCalls()].flatMap((call) =>
      stripVTControlCharacters(String(call.args[0])).split('\n')
    );

  const SAVE_THE_STYLESHEET = "Hint: save the stylesheet in 'src/static' and link it as '/css/site.css'.";

  it('lists each <link> it removed under its file, and where to save a stylesheet once', () => {
    reportHtmlNotices(
      [
        { kind: 'linkDropped', line: 3, file: header },
        { kind: 'linkDropped', line: 4, file: header }
      ],
      source
    );

    expect(warn.callCount).to.equal(1);
    expect(printed()).to.deep.equal([
      "'components/header.html'",
      "  line 3: '<link>' is not supported.",
      "  line 4: '<link>' is not supported.",
      SAVE_THE_STYLESHEET
    ]);
  });

  it('lists each @import it removed under its file or stylesheet, with what to do', () => {
    const stylesheet = new FilePath(source.join('static').join('css'), new FileName('site.css'));
    reportHtmlNotices(
      [
        { kind: 'importDropped', line: 2, file: header },
        { kind: 'linkDropped', line: 5, file: header },
        { kind: 'importDropped', line: 1, file: stylesheet }
      ],
      source
    );

    expect(printed()).to.deep.equal([
      "'components/header.html'",
      "  line 2: '@import' is not supported. Copy the imported CSS into this file.",
      "  line 5: '<link>' is not supported.",
      "'static/css/site.css'",
      "  line 1: '@import' is not supported. Copy the imported CSS into this file.",
      SAVE_THE_STYLESHEET
    ]);
  });

  it('says which rule has no effect, and the selector to write instead on its line', () => {
    reportHtmlNotices(
      [
        { kind: 'pageSelector', line: 3, selector: 'html, body', instead: ':host', file: header },
        { kind: 'pageSelector', line: 7, selector: 'html.dark .band', instead: '.dark .band', file: header },
        { kind: 'pageSelector', line: 8, selector: ':root', instead: ':host', file: header }
      ],
      source
    );

    expect(message.called).to.be.false;
    expect(printed()).to.deep.equal([
      "'components/header.html'",
      "  line 3: 'html, body' is not supported. Use ':host' instead.",
      "  line 7: 'html.dark .band' is not supported. Use '.dark .band' instead.",
      "  line 8: ':root' is not supported. Use ':host' instead."
    ]);
  });

  it('says nothing without a notice', () => {
    reportHtmlNotices([], source);

    expect(warn.called).to.be.false;
    expect(message.called).to.be.false;
  });
});

describe('reportShadowedFiles', () => {
  let warn: sinon.SinonStub;

  beforeEach(() => {
    warn = sinon.stub(log, 'warn');
  });

  afterEach(() => {
    sinon.restore();
  });

  const printed = () => stripVTControlCharacters(String(warn.firstCall.args[0]));

  it('names one file that replaces a generated one', () => {
    reportShadowedFiles([new FileName('robots.txt')]);

    expect(printed()).to.equal("'robots.txt' in 'static' replaces the file the portal would have generated.");
  });

  it('lists the files that replace generated ones as a sentence would', () => {
    reportShadowedFiles([new FileName('robots.txt'), new FileName('sitemap.xml'), new FileName('llms.txt')]);

    expect(printed()).to.equal(
      "'robots.txt', 'sitemap.xml' and 'llms.txt' in 'static' replace the files the portal would have generated."
    );
  });
});

describe('reportContentNotices', () => {
  const source = new DirectoryPath('src');
  const inContent = (name: string) => new FilePath(source.join('content'), new FileName(name));

  const warningsFor = (notices: Partial<ContentNotices>) => {
    const warn = sinon.stub(log, 'warn');
    try {
      reportContentNotices(
        {
          hiddenPages: [],
          unpublishedPages: [],
          unreadIncludes: [],
          ignoredNavigationFiles: [],
          sharedTabNames: [],
          noTabsListed: undefined,
          unseenHomeTitle: undefined,
          failingNames: [],
          failingImages: [],
          ...notices
        },
        source
      );
      return warn.getCalls().map((call) => stripVTControlCharacters(String(call.args[0])));
    } finally {
      warn.restore();
    }
  };

  it('warns of each name and image that fails only in the preview, or only on a newer Node.js', () => {
    const file = inContent('a^b.md');
    const image = { file, line: 5, address: './50%25.png', isInPath: true, failsIn: 'preview' as const };

    expect(
      warningsFor({
        failingNames: [
          { path: source.join('content', '(100%)'), characters: ['%'], isShown: true, failsIn: 'preview' },
          { path: file, characters: ['^'], isShown: true, failsIn: 'newerNode' }
        ],
        failingImages: [image]
      })
    ).to.deep.equal([
      `A name in '${source}' has a character the portal builds with, but apimatic portal serve can't show:`,
      `A name in '${source}' has a character the portal can't be built with on Node.js 24 and later:`,
      "'content/a^b.md'\n  line 5: './50%25.png' is a file with a '%' in its path, which apimatic portal serve can't show."
    ]);
  });

  it('names each file that looks like a page and is none, and how to publish it', () => {
    const rule = "A file or folder whose name starts with '_' is only there for pages to include.";

    expect(warningsFor({ unpublishedPages: [inContent('_a.md')] })).to.deep.equal([
      `'content/_a.md' is not published. ${rule} To publish it, take the '_' off the name.`
    ]);
    expect(warningsFor({ unpublishedPages: [inContent('_a.md'), inContent('_b.md')] })).to.deep.equal([
      `'content/_a.md' and 'content/_b.md' are not published. ${rule} To publish them, take the '_' off the name.`
    ]);
  });

  it('names each .md page with an <include> and its line, and how to make it work', () => {
    const [index, guide] = [
      { file: inContent('index.md'), line: 12 },
      { file: inContent('guide.md'), line: 5 }
    ];
    const rule = "'<include>', which works only in an '.mdx' page: readers see its path in place of the file.";

    expect(warningsFor({ unreadIncludes: [index] })).to.deep.equal([
      `'content/index.md:12' has an ${rule} Rename the page to '.mdx'.`
    ]);
    expect(warningsFor({ unreadIncludes: [index, guide] })).to.deep.equal([
      `'content/index.md:12' and 'content/guide.md:5' have an ${rule} Rename the pages to '.mdx'.`
    ]);
  });

  it('says nothing when there is nothing to say', () => {
    expect(warningsFor({})).to.deep.equal([]);
  });
});

describe('reportSharedTabNames', () => {
  const source = new DirectoryPath('project').join('src');
  const content = source.join('content');
  const guidesNavigation = new FilePath(content.join('guides'), new FileName('nav.json'));
  let lines: string[];

  const printed = () => lines.join('\n');

  beforeEach(() => {
    lines = [];
    const record = (text?: string | string[]) => {
      lines.push(stripVTControlCharacters(String(text)));
    };
    sinon.stub(log, 'warn').callsFake(record);
    sinon.stub(log, 'message').callsFake(record);
  });

  afterEach(() => {
    sinon.restore();
  });

  it('says nothing when no two tabs share a name', () => {
    reportSharedTabNames([], source);

    expect(printed()).to.equal('');
  });

  it('gives each spelling of a name that differs only in case', () => {
    reportSharedTabNames(
      [
        {
          name: 'guides',
          tabs: [
            { owner: { kind: 'home' }, name: 'guides', namedBy: new FilePath(content, new FileName('nav.json')) },
            { owner: { kind: 'folder', directory: content.join('guides') }, name: 'Guides', namedBy: guidesNavigation }
          ]
        }
      ],
      source
    );

    expect(printed()).to.contain(
      "  • 'guides' and 'Guides': the Home tab (titled in 'content/nav.json') and the tab of the 'guides' folder"
    );
  });

  it('names each tab by what gives it the name, and says how to rename it', () => {
    reportSharedTabNames(
      [
        {
          name: 'Guides',
          tabs: [
            { owner: { kind: 'home' }, name: 'Guides', namedBy: new FilePath(content, new FileName('nav.json')) },
            { owner: { kind: 'folder', directory: content.join('guides') }, name: 'Guides', namedBy: guidesNavigation },
            {
              owner: { kind: 'apiReference' },
              name: 'Guides',
              namedBy: new FilePath(content.join('api'), new FileName('index.md'))
            }
          ]
        },
        {
          name: 'SDKs',
          tabs: [
            {
              owner: { kind: 'folder', directory: content.join('sdk-docs') },
              name: 'SDKs',
              namedBy: new FilePath(content.join('sdk-docs'), new FileName('index.md'))
            },
            { owner: { kind: 'generated', section: SDK_SECTION }, name: 'SDKs', namedBy: null }
          ]
        },
        {
          name: 'Home',
          tabs: [
            { owner: { kind: 'home' }, name: 'Home', namedBy: null },
            {
              owner: { kind: 'folder', directory: content.join('home') },
              name: 'Home',
              namedBy: null
            }
          ]
        }
      ],
      source
    );

    expect(printed().split('\n')).to.deep.equal([
      'More than one tab has the same name, or one that differs only in case, so readers cannot tell them apart:',
      "  • 'Guides': the Home tab (titled in 'content/nav.json'), the tab of the 'guides' folder (titled in " +
        "'content/guides/nav.json') and the API reference (titled in 'content/api/index.md')",
      "  • 'SDKs': the tab of the 'sdk-docs' folder (titled in 'content/sdk-docs/index.md') and the tab of the " +
        'SDK pages',
      "  • 'Home': the Home tab and the tab of the 'home' folder (named after the folder)",
      "Rename all but one tab of each name with a 'title' in its folder's 'nav.json', or in " +
        "'content/nav.json' for the Home tab; the SDKs and Context Plugin sections keep their names."
    ]);
  });
});

describe('reportNoTabsListed', () => {
  const source = new DirectoryPath('project').join('src');
  const rootNavigation = new FilePath(source.join('content'), new FileName('nav.json'));
  let lines: string[];

  beforeEach(() => {
    lines = [];
    sinon.stub(log, 'warn').callsFake((text?: string | string[]) => {
      lines.push(stripVTControlCharacters(String(text)));
    });
  });

  afterEach(() => {
    sinon.restore();
  });

  it('says nothing when the root file lists its tabs, empty or not', () => {
    reportNoTabsListed(undefined, source);

    expect(lines).to.deep.equal([]);
  });

  // The line offered names what nothing places, so following it collides with nothing in `pages`.
  it('names the file and the nodes nothing places, with both ways to say so on purpose', () => {
    reportNoTabsListed(
      {
        file: rootNavigation,
        unplaced: [
          { kind: 'generated', section: SDK_SECTION },
          { kind: 'generated', section: PLUGIN_SECTION },
          { kind: 'apiReference' }
        ]
      },
      source
    );

    expect(lines).to.deep.equal([
      "'content/nav.json' has no 'tabs', so nothing is a tab: the header shows no tab bar, and SDKs, Context " +
        "Plugin and the API reference are folders in Home's sidebar. Add " +
        '\'"tabs": ["apimatic:sdks","apimatic:plugin","apimatic:api"]\' to show them as tabs, or \'"tabs": []\' ' +
        'to keep this sidebar.'
    ]);
  });

  it('says there is no root file when there is none, and names only the nodes there are', () => {
    reportNoTabsListed(
      { file: undefined, unplaced: [{ kind: 'generated', section: SDK_SECTION }, { kind: 'apiReference' }] },
      source
    );

    expect(lines).to.deep.equal([
      "There is no 'content/nav.json', so nothing is a tab: the header shows no tab bar, and SDKs and the API " +
        'reference are folders in Home\'s sidebar. Add the file with \'"tabs": ["apimatic:sdks","apimatic:api"]\' ' +
        'to show them as tabs, or \'"tabs": []\' to keep this sidebar.'
    ]);
  });
});

describe('reportUnseenHomeTitle', () => {
  const source = new DirectoryPath('project').join('src');
  let lines: string[];

  beforeEach(() => {
    lines = [];
    sinon.stub(log, 'warn').callsFake((text?: string | string[]) => {
      lines.push(stripVTControlCharacters(String(text)));
    });
  });

  afterEach(() => {
    sinon.restore();
  });

  it('says nothing when the title has a tab bar to show in', () => {
    reportUnseenHomeTitle(undefined, source);

    expect(lines).to.deep.equal([]);
  });

  it('says the title shows nowhere while Home is the only tab', () => {
    reportUnseenHomeTitle(new FilePath(source.join('content'), new FileName('nav.json')), source);

    expect(lines).to.deep.equal([
      "'content/nav.json' names the Home tab with 'title', but Home is the only tab and one tab draws no tab bar, " +
        "so the name shows nowhere. Name a tab in 'tabs', or remove the setting."
    ]);
  });
});

describe('reportUnmergedSpecs', () => {
  const source = new DirectoryPath('project').join('src');
  const spec = source.join('spec');
  let lines: string[];

  beforeEach(() => {
    lines = [];
    sinon.stub(log, 'warn').callsFake((text?: string | string[]) => {
      lines.push(stripVTControlCharacters(String(text)));
    });
  });

  afterEach(() => {
    sinon.restore();
  });

  it('says nothing when the specs are merged, or there is one', () => {
    reportUnmergedSpecs([], source);

    expect(lines).to.deep.equal([]);
  });

  it('names the specs, says the SDKs cover one of them, and how to cover them all', () => {
    reportUnmergedSpecs(
      [new FilePath(spec, new FileName('orders.json')), new FilePath(spec, new FileName('items.json'))],
      source
    );

    expect(lines).to.deep.equal([
      "'spec/orders.json' and 'spec/items.json' are separate API definitions, and the SDKs are generated from one " +
        "of them only. To cover them all, give each its own folder and set 'MergeConfiguration.MergeApis' to " +
        "true in an 'APIMATIC-META.json' beside the folders."
    ]);
  });
});

describe('reportLeftOutSpecs', () => {
  const source = new DirectoryPath('project').join('src');
  const spec = source.join('spec');
  let lines: string[];

  beforeEach(() => {
    lines = [];
    sinon.stub(log, 'warn').callsFake((text?: string | string[]) => {
      lines.push(stripVTControlCharacters(String(text)));
    });
  });

  afterEach(() => {
    sinon.restore();
  });

  it('says nothing when no API definition sits beside the merged folders', () => {
    reportLeftOutSpecs([], source);

    expect(lines).to.deep.equal([]);
  });

  it('names the one left out, and how to include it', () => {
    reportLeftOutSpecs([new FilePath(spec, new FileName('orders.json'))], source);

    expect(lines).to.deep.equal([
      "'spec/orders.json' is left out of the portal and the SDKs, as 'APIMATIC-META.json' merges only the folders " +
        'beside it. To include it, move it into a folder of its own, adding the folder to ' +
        "'MergeOrderOfDirectories' when the file lists folders."
    ]);
  });

  it('names several as a sentence would', () => {
    reportLeftOutSpecs(
      [new FilePath(spec, new FileName('orders.json')), new FilePath(spec, new FileName('items.json'))],
      source
    );

    expect(lines).to.deep.equal([
      "'spec/orders.json' and 'spec/items.json' are left out of the portal and the SDKs, as 'APIMATIC-META.json' " +
        'merges only the folders beside it. To include them, move each into a folder of its own, adding the ' +
        "folders to 'MergeOrderOfDirectories' when the file lists folders."
    ]);
  });
});
