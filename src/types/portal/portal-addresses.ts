import { Result } from 'neverthrow';
import { SiteAddress } from './config/site-address.js';
import { OAUTH_CALLBACK_ADDRESS } from './content-tree.js';
import { WrittenAddress } from './custom-html.js';
import { GeneratedSection } from './generated-pages.js';
import { DOWNLOADS_ADDRESS } from './portal-downloads.js';
import { API_REFERENCE_NAME } from './portal-navigation.js';

/** A link into the portal from a header or footer that would reach nothing, with its line. */
export type LinkNotice =
  | { kind: 'unmatchedLink'; line: number; address: string }
  // Written with the path the portal is served under, which the build adds to it again; `fix` is the link without it.
  | { kind: 'pathInLink'; line: number; address: string; path: string; fix: string };

// The browser resolves the address against some page of the portal; which one does not change its path.
const ANY_PAGE = 'http://portal.invalid/';

/** The path a browser asks for at an address into the portal, unescaped, its query and fragment aside. */
export const requestedPath = Result.fromThrowable((address: string) =>
  decodeURIComponent(new URL(address, ANY_PAGE).pathname)
);

/** What a built portal serves, which a link into it from a header or footer is judged against. */
export class PortalAddresses {
  private constructor(
    /** Served at exactly these. */
    private readonly addresses: ReadonlySet<string>,
    /** Pages or files the build writes below these, which only the build knows. */
    private readonly folders: readonly string[]
  ) {}

  /** `files` are those served as they are: `static/`'s, and those the build writes at the root. */
  public static of(pages: string[], sections: GeneratedSection[], files: string[]): PortalAddresses {
    // Home is always there, as is a section's own page; the content source escapes a page's address.
    const all = ['/', ...pages.map((page) => decodeURIComponent(page)), ...sections.map(({ folder }) => `/${folder}`)];
    const twins = all.map((page) => (page === '/' ? '/index.md' : `${page}.md`));
    // Nothing is written at the reference's own address or the downloads', only below them.
    return new PortalAddresses(new Set([...all, ...twins, OAUTH_CALLBACK_ADDRESS, ...files]), [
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
    const path = site !== null && site.hasPath() ? site.pathOf('') : '';
    const rest = address.slice(path.length);
    if (path !== '' && address.startsWith(path) && /^([/?#]|$)/.test(rest)) {
      const fix = rest.startsWith('/') ? rest : `/${rest}`;
      if (this.serves(fix)) {
        return { kind: 'pathInLink', line, address, path, fix };
      }
    }
    return { kind: 'unmatchedLink', line, address };
  }

  /** Whether something is served at `address`, read as a browser does, its query and fragment and a trailing `/` aside. */
  public serves(address: string): boolean {
    // A link it cannot read is one it cannot judge.
    const decoded = requestedPath(address);
    if (decoded.isErr()) {
      return true;
    }
    const path = decoded.value.length > 1 ? decoded.value.replace(/\/+$/, '') : decoded.value;
    return this.addresses.has(path) || this.folders.some((folder) => path.startsWith(`${folder}/`));
  }
}
