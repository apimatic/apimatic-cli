import { expect } from 'chai';
import { requestedPath, withoutStaticFolder } from '../../../src/types/portal/portal-addresses';

describe('requestedPath', () => {
  it('is the address unescaped, without its query, its fragment or a trailing slash', () => {
    expect(requestedPath('/images/my%20logo.png?v=2#top')).to.equal('/images/my logo.png');
    expect(requestedPath('/guides/intro/')).to.equal('/guides/intro');
    expect(requestedPath('/')).to.equal('/');
  });

  it('is read as a browser reads it: a backslash for a slash, and dots walked', () => {
    expect(requestedPath('\\images\\logo.png')).to.equal('/images/logo.png');
    expect(requestedPath('/images/x/../logo.png')).to.equal('/images/logo.png');
  });

  // A separator to one host and a character to another: unescaped, `/..%2fapimatic.json` would leave `static/`.
  it('is none for an address with an escaped slash, or with an escape it cannot read', () => {
    expect(requestedPath('/..%2fapimatic.json')).to.be.null;
    expect(requestedPath('/images%5Clogo.png')).to.be.null;
    expect(requestedPath('/guides/%E0%A4%A')).to.be.null;
    expect(requestedPath('//')).to.be.null;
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
