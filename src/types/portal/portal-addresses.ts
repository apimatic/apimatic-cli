import { Result } from 'neverthrow';
import { withoutTrailing } from '../../utils/string-utils.js';
import { SiteAddress } from './config/site-address.js';
import { OAUTH_CALLBACK_ADDRESS } from './content-tree.js';
import { WrittenAddress } from './custom-html.js';
import { GeneratedSection } from './generated-pages.js';
import { DOWNLOADS_ADDRESS } from './portal-downloads.js';
import { API_REFERENCE_NAME } from './portal-navigation.js';

/** A link into the portal from a header or footer that would reach nothing, with its line. */
export type LinkNotice =
  | { kind: 'unmatchedLink'; line: number; address: string }
  // Written with the path the portal is served under, which the build adds again; `fix` is the link without it.
  | { kind: 'pathInLink'; line: number; address: string; path: string; fix: string };

// The browser resolves the address against some page of the portal; which one does not change its path.
const ANY_PAGE = 'https://portal.invalid/';

/** The path a browser asks for at an address into the portal: unescaped, its query, fragment and trailing `/` aside. */
export const requestedPath = Result.fromThrowable((address: string) => {
  const { pathname } = new URL(address, ANY_PAGE);
  // A separator to one host and a character to another, so the address is no more read than a broken escape.
  if (/%(2f|5c)/i.test(pathname)) {
    throw new URIError(`'${address}' holds an escaped slash`);
  }
  return withoutTrailing(decodeURIComponent(pathname), '/') || '/';
});

/** `address` as it reads without the path the portal is served under, when it was written with that `path`. */
export function withoutSitePath(address: string, site: SiteAddress | null): { path: string; fix: string } | null {
  const path = site?.hasPath() ? site.pathOf('') : '';
  const rest = address.slice(path.length);
  if (path === '' || !address.startsWith(path) || !/^([/?#]|$)/.test(rest)) {
    return null;
  }
  return { path, fix: rest.startsWith('/') ? rest : `/${rest}` };
}

/** What a built portal serves, which a link into it from a header or footer is judged against. */
export class PortalAddresses {
  private constructor(
    private readonly addresses: ReadonlySet<string>,
    /** Pages or files the build writes below these, which only the build knows. */
    private readonly folders: readonly string[]
  ) {}

  /** `files` are the paths served as they are: those `static/` holds, and those the build writes at the root. */
  public static of(pages: string[], sections: GeneratedSection[], files: string[]): PortalAddresses {
    // Home is always there, as is a section's own page; the content source escapes a page's address.
    const all = ['/', ...pages.map((page) => decodeURIComponent(page)), ...sections.map(({ folder }) => `/${folder}`)];
    const twins = all.map((page) => (page === '/' ? '/index.md' : `${page}.md`));
    // A page is written as its folder's `index.html`, which a host serves by that name as well.
    const written = [...all, OAUTH_CALLBACK_ADDRESS].map((page) => `${withoutTrailing(page, '/')}/index.html`);
    // Nothing is written at the reference's own address or the downloads', only below them.
    return new PortalAddresses(new Set([...all, ...twins, ...written, OAUTH_CALLBACK_ADDRESS, ...files]), [
      `/${API_REFERENCE_NAME}`,
      `/${DOWNLOADS_ADDRESS}`,
      ...sections.map(({ folder }) => `/${folder}`)
    ]);
  }

  /** What `link` would reach nothing as, or null; one written with `site`'s path in front has the path twice. */
  public notice({ line, address }: WrittenAddress, site: SiteAddress | null): LinkNotice | null {
    if (this.serves(address)) {
      return null;
    }
    const written = withoutSitePath(address, site);
    return written !== null && this.serves(written.fix)
      ? { kind: 'pathInLink', line, address, ...written }
      : { kind: 'unmatchedLink', line, address };
  }

  public serves(address: string): boolean {
    // A link it cannot read is one it cannot judge.
    return requestedPath(address).match(
      (path) => this.addresses.has(path) || this.folders.some((folder) => path.startsWith(`${folder}/`)),
      () => true
    );
  }
}
