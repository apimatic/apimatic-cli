import { expect } from 'chai';
import { SiteAddress } from '../../../src/types/portal/config/site-address';
import { PLUGIN_SECTION, SDK_SECTION } from '../../../src/types/portal/generated-pages';
import { LinkNotice, PortalAddresses, requestedPath } from '../../../src/types/portal/portal-addresses';

describe('PortalAddresses', () => {
  // As the content source gives them, each segment escaped.
  const addresses = PortalAddresses.of(
    ['/guides/intro', '/guides', '/my%20page', '/guides/caf%C3%A9', '/Authentication'],
    [SDK_SECTION],
    ['/llms.txt', '/images/logo.png']
  );

  const site = (url: string) => SiteAddress.parse(url, 'portal.site.url')._unsafeUnwrap();
  const notice = (address: string, at: SiteAddress | null = null): LinkNotice | null =>
    addresses.notice({ line: 3, address }, at);

  it('finds every kind of address a portal serves', () => {
    for (const address of [
      '/',
      '/index.md',
      '/guides/intro',
      '/guides/intro.md',
      '/guides',
      '/api/calculator/operations/add',
      '/api/search.json',
      '/sdks',
      '/sdks.md',
      '/sdks/typescript',
      '/oauth/callback',
      '/__downloads/sdk/typescript.zip',
      '/images/logo.png',
      '/llms.txt'
    ]) {
      expect(notice(address), address).to.be.null;
    }
  });

  it('reads a link as a browser does: its query, fragment and a trailing slash aside, escapes decoded', () => {
    for (const address of [
      '/guides/intro?tab=sdk',
      '/guides/intro#install',
      '/guides/intro/',
      '/guides/./intro',
      '/guides/x/../intro',
      '\\guides\\intro',
      '/my%20page',
      '/my page',
      '/guides/café',
      '/guides/caf%C3%A9',
      '/my%20page.md'
    ]) {
      expect(notice(address), address).to.be.null;
    }
  });

  it('speaks of a link that reaches nothing: a typo, another case, a section the portal does not have', () => {
    for (const address of ['/guide/intro', '/authentication', '/context-plugin', '/pricing', '/images/Logo.png']) {
      expect(notice(address), address).to.deep.equal({ kind: 'unmatchedLink', line: 3, address });
    }
  });

  // The build writes the reference's pages below it, and the downloads' files, but nothing at either's own address.
  it("speaks of the reference's own address and the downloads', unless a page of the user's is there", () => {
    for (const address of ['/api', '/api/', '/__downloads']) {
      expect(notice(address), address).to.deep.include({ kind: 'unmatchedLink' });
    }
    expect(PortalAddresses.of(['/api'], [], []).notice({ line: 1, address: '/api' }, null)).to.be.null;
  });

  it('says nothing of a link it cannot read', () => {
    expect(notice('/guides/%E0%A4%A')).to.be.null;
  });

  // A host serves a page's `index.html` by that name as well as at the page's address.
  it('finds a page by the file the build writes it as', () => {
    for (const address of [
      '/index.html',
      '/guides/intro/index.html',
      '/sdks/index.html',
      '/oauth/callback/index.html'
    ]) {
      expect(notice(address), address).to.be.null;
    }
    expect(notice('/pricing/index.html')).to.deep.include({ kind: 'unmatchedLink' });
  });

  describe('the path a browser asks for', () => {
    it('is the address unescaped, without its query, its fragment or a trailing slash', () => {
      expect(requestedPath('/images/my%20logo.png?v=2#top')._unsafeUnwrap()).to.equal('/images/my logo.png');
      expect(requestedPath('/guides/intro/')._unsafeUnwrap()).to.equal('/guides/intro');
      expect(requestedPath('/')._unsafeUnwrap()).to.equal('/');
    });

    // A separator to one host and a character to another: unescaped, `/..%2fapimatic.json` would leave `static/`.
    it('is none for an address with an escaped slash, which is then not judged', () => {
      expect(requestedPath('/..%2fapimatic.json').isErr()).to.be.true;
      expect(requestedPath('/images%5Clogo.png').isErr()).to.be.true;
      expect(notice('/guides%2Fintro')).to.be.null;
    });
  });

  it('speaks of the other sections when the portal has them', () => {
    const withPlugin = PortalAddresses.of([], [PLUGIN_SECTION], []);

    expect(withPlugin.notice({ line: 1, address: '/context-plugin' }, null)).to.be.null;
    expect(withPlugin.notice({ line: 1, address: '/sdks' }, null)).to.deep.include({ kind: 'unmatchedLink' });
  });

  describe('under a sub-path', () => {
    it('names the fix for a link written with the path the build adds', () => {
      expect(notice('/docs/guides/intro#install', site('https://example.com/docs'))).to.deep.equal({
        kind: 'pathInLink',
        line: 3,
        address: '/docs/guides/intro#install',
        path: '/docs',
        fix: '/guides/intro#install'
      });
      expect(notice('/docs', site('https://example.com/docs'))).to.deep.include({ kind: 'pathInLink', fix: '/' });
      expect(notice('/docs/v2/guides', site('https://example.com/docs/v2'))).to.deep.include({ fix: '/guides' });
    });

    it('speaks of it as of any other when nothing is there without the path either', () => {
      expect(notice('/docs/pricing', site('https://example.com/docs'))).to.deep.include({ kind: 'unmatchedLink' });
      expect(notice('/docsguides/intro', site('https://example.com/docs'))).to.deep.include({
        kind: 'unmatchedLink'
      });
    });

    it('does not take a link for one with the path when the portal is at the root', () => {
      expect(notice('/docs/guides/intro', site('https://docs.example.com'))).to.deep.include({
        kind: 'unmatchedLink'
      });
    });

    it('judges a link that reaches a page as it is written, path or not', () => {
      expect(notice('/guides/intro', site('https://example.com/docs'))).to.be.null;
    });
  });
});
