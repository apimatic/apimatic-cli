import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import sinon from 'sinon';
import { log } from '@clack/prompts';
import { PortalGeneratePrompts } from '../../../src/prompts/portal/generate.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { SiteAddress } from '../../../src/types/portal/config/site-address.js';

describe('PortalGeneratePrompts', () => {
  describe('the next steps', () => {
    const portal = new DirectoryPath('portal');

    // Boxed or not depending on the terminal's width, but each sentence stays on a line of its own.
    const printed = (zipped: boolean, url: string | null) => {
      const site = url === null ? null : SiteAddress.parse(url, 'portal.site.url')._unsafeUnwrap();
      const write = sinon.stub(process.stdout, 'write').returns(true);
      try {
        new PortalGeneratePrompts().nextSteps(portal, zipped, site);
      } finally {
        write.restore();
      }
      return stripVTControlCharacters(write.args.map(([chunk]) => String(chunk)).join(''));
    };

    it('sends a portal at the root of a host, or with no address, to any static host', () => {
      for (const url of ['https://docs.example.com', null]) {
        const note = printed(false, url);

        expect(note).to.contain(`Upload the contents of '${portal}' to any static host.`);
        expect(note).to.contain("Configure '404.html' as the error document so deep links resolve.");
        expect(note).to.not.contain('robots.txt');
        expect(note).to.not.contain('locally');
      }
    });

    it('says where to unpack the archive at the root', () => {
      expect(printed(true, 'https://docs.example.com')).to.contain(
        `Unpack 'portal.zip' in '${portal}' onto any static host.`
      );
    });

    // Its styles and scripts are requested under the path, so served anywhere else it loads without them.
    it('says a portal under a path must be served there, with 404.html for the pages under it', () => {
      const note = printed(false, 'https://acme.github.io/docs/');

      expect(note).to.contain(`Upload the contents of '${portal}' so they are served at https://acme.github.io/docs/.`);
      expect(note).to.contain(
        "To check the portal locally, serve it under '/docs/': from the root of a local server, its pages load " +
          'without their styles and scripts.'
      );
      expect(note).to.contain("Serve '404.html' for missing pages under '/docs/', so deep links resolve.");
      expect(note).to.not.contain('any static host');
    });

    it('says where to unpack the archive under a path', () => {
      expect(printed(true, 'https://acme.github.io/docs')).to.contain(
        `Unpack 'portal.zip' in '${portal}' so its contents are served at https://acme.github.io/docs/.`
      );
    });

    it('says why a portal under a path has no robots.txt, and what to add at the root', () => {
      expect(printed(false, 'https://acme.github.io/docs')).to.contain(
        "Crawlers read 'robots.txt' only at the root of a host, so none is generated. If you control the root, " +
          "add 'Sitemap: https://acme.github.io/docs/sitemap.xml' to its 'robots.txt'."
      );
    });
  });

  describe('the pages a build could not render', () => {
    let warn: sinon.SinonStub;
    let message: sinon.SinonStub;

    beforeEach(() => {
      warn = sinon.stub(log, 'warn');
      message = sinon.stub(log, 'message');
    });

    afterEach(() => {
      sinon.restore();
    });

    const said = (stub: sinon.SinonStub) =>
      stub.getCalls().map((call) => stripVTControlCharacters(String(call.args[0])));

    it('names the page, what it means for a reader, and what the page threw', () => {
      new PortalGeneratePrompts().pagesNotRendered(['/guides/host'], ['ReferenceError: window is not defined']);

      expect(said(warn)).to.deep.equal([
        "The build could not render '/guides/host', so the page is published without its content. " +
          "A reader's browser renders it again, and shows an error in place of the portal if it fails there too."
      ]);
      expect(said(message)).to.deep.equal(['ReferenceError: window is not defined']);
    });

    // One broken component stops every page that uses it.
    it('names the first five of many pages and errors, and counts the other pages', () => {
      const pages = ['/a', '/b', '/c', '/d', '/e', '/f', '/g'];
      const errors = ['Error: 1', 'Error: 2', 'Error: 3', 'Error: 4', 'Error: 5', 'Error: 6'];

      new PortalGeneratePrompts().pagesNotRendered(pages, errors);

      expect(said(warn)).to.deep.equal([
        "The build could not render '/a', '/b', '/c', '/d', '/e' and 2 more, so these pages are published without " +
          "their content. A reader's browser renders each again, and shows an error in place of the portal if one " +
          'fails there too.'
      ]);
      expect(said(message)).to.deep.equal(['Error: 1\nError: 2\nError: 3\nError: 4\nError: 5']);
    });

    it('says nothing of a build whose pages all rendered, and prints no errors where the build printed none', () => {
      const prompts = new PortalGeneratePrompts();
      prompts.pagesNotRendered([], []);
      prompts.pagesNotRendered(['/'], []);

      expect(said(warn)).to.have.lengthOf(1);
      expect(said(message)).to.deep.equal([]);
    });
  });
});
