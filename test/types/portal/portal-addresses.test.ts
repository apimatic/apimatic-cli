import { expect } from 'chai';
import { SiteAddress } from '../../../src/types/portal/config/site-address';
import { requestedPath, withoutSitePath, withoutStaticFolder } from '../../../src/types/portal/portal-addresses';

describe('requestedPath', () => {
  it('is the address unescaped, without its query, its fragment or a trailing slash', () => {
    expect(requestedPath('/images/my%20logo.png?v=2#top')._unsafeUnwrap()).to.equal('/images/my logo.png');
    expect(requestedPath('/guides/intro/')._unsafeUnwrap()).to.equal('/guides/intro');
    expect(requestedPath('/')._unsafeUnwrap()).to.equal('/');
  });

  it('is read as a browser reads it: a backslash for a slash, and dots walked', () => {
    expect(requestedPath('\\images\\logo.png')._unsafeUnwrap()).to.equal('/images/logo.png');
    expect(requestedPath('/images/x/../logo.png')._unsafeUnwrap()).to.equal('/images/logo.png');
  });

  // A separator to one host and a character to another: unescaped, `/..%2fapimatic.json` would leave `static/`.
  it('is none for an address with an escaped slash, or with an escape it cannot read', () => {
    expect(requestedPath('/..%2fapimatic.json').isErr()).to.be.true;
    expect(requestedPath('/images%5Clogo.png').isErr()).to.be.true;
    expect(requestedPath('/guides/%E0%A4%A').isErr()).to.be.true;
  });
});

describe('withoutSitePath', () => {
  const site = (url: string) => SiteAddress.parse(url, 'portal.site.url')._unsafeUnwrap();

  it('is the address without the path the build adds, when it was written with it', () => {
    expect(withoutSitePath('/docs/guides/intro#install', site('https://example.com/docs'))).to.deep.equal({
      path: '/docs',
      fix: '/guides/intro#install'
    });
    expect(withoutSitePath('/docs', site('https://example.com/docs'))).to.deep.equal({ path: '/docs', fix: '/' });
    expect(withoutSitePath('/docs?q=x', site('https://example.com/docs'))).to.deep.include({ fix: '/?q=x' });
    expect(withoutSitePath('/docs/v2/guides', site('https://example.com/docs/v2'))).to.deep.include({
      path: '/docs/v2',
      fix: '/guides'
    });
  });

  it('is none for an address that only starts with the same letters, or does not hold the path', () => {
    expect(withoutSitePath('/docsguides/intro', site('https://example.com/docs'))).to.be.null;
    expect(withoutSitePath('/guides/intro', site('https://example.com/docs'))).to.be.null;
  });

  it('is none for a portal at the root of its host, or with no address', () => {
    expect(withoutSitePath('/docs/guides/intro', site('https://docs.example.com'))).to.be.null;
    expect(withoutSitePath('/docs/guides/intro', null)).to.be.null;
  });
});

describe('withoutStaticFolder', () => {
  it('is where the portal serves a file named from src, with or without a leading slash', () => {
    expect(withoutStaticFolder('static/images/logo.png')).to.equal('/images/logo.png');
    expect(withoutStaticFolder('/static/images/logo.png')).to.equal('/images/logo.png');
    expect(withoutStaticFolder('/static/fonts/acme.woff2?v=2')).to.equal('/fonts/acme.woff2?v=2');
  });

  it('is none for an address that names no file in the folder, or another folder', () => {
    for (const address of ['/images/logo.png', 'images/static/logo.png', '/static', '/static/', '/statics/x.png']) {
      expect(withoutStaticFolder(address), address).to.be.null;
    }
  });
});
