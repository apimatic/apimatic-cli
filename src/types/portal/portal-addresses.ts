import { Result } from 'neverthrow';
import { SiteAddress } from './config/site-address.js';
import { OAUTH_CALLBACK_ADDRESS } from './content-tree.js';
import { PortalLink } from './custom-html.js';
import { GeneratedSection } from './generated-pages.js';
import { DOWNLOADS_ADDRESS } from './portal-downloads.js';
import { API_REFERENCE_NAME } from './portal-navigation.js';

/** A link into the portal from a header or footer that would reach nothing, with its line. */
export type LinkNotice =
  | { kind: 'unmatchedLink'; line: number; address: string }
  // Written with the path the portal is served under, which the build adds to it again; `fix` is the link without it.
  | { kind: 'pathInLink'; line: number; address: string; path: string; fix: string };

// The browser resolves the link against some page of the portal; which one does not change its path.
const ANY_PAGE = 'http://portal.invalid/';

// A link it cannot read is one it cannot judge.
const decodedPath = Result.fromThrowable((address: string) => decodeURIComponent(new URL(address, ANY_PAGE).pathname));

/** What a built portal serves, which a link into it from a header or footer is judged against. */
export class PortalAddresses {
  private constructor(
    /** Served at exactly these. */
    private readonly addresses: ReadonlySet<string>,
    /** Pages or files the build writes below these, which only the build knows. */
    private readonly folders: readonly string[]
  ) {}

  /**
   * `pages` are the content pages' addresses, `sections` the generated sections this portal has, and `files` the
   * addresses of the files served as they are: those in `static/` and those the build writes at the root.
   */
  public static of(pages: string[], sections: GeneratedSection[], files: string[]): PortalAddresses {
    // The home page is there with or without a page of the user's, and a section has a page at its own address. The
    // content source escapes a page's address, and a link is judged unescaped.
    const all = ['/', ...pages.map((page) => decodeURIComponent(page)), ...sections.map(({ folder }) => `/${folder}`)];
    // Each page has its Markdown twin.
    const twins = all.map((page) => (page === '/' ? '/index.md' : `${page}.md`));
    // Nothing is written at the reference's own address or the downloads', only below them.
    return new PortalAddresses(new Set([...all, ...twins, OAUTH_CALLBACK_ADDRESS, ...files]), [
      `/${API_REFERENCE_NAME}`,
      `/${DOWNLOADS_ADDRESS}`,
      ...sections.map(({ folder }) => `/${folder}`)
    ]);
  }

  /**
   * What `link` would reach nothing as, or null when it reaches something or cannot be judged. `site` is where the
   * portal is hosted: a link written with its path in front would have the path twice.
   */
  public notice({ line, address }: PortalLink, site: SiteAddress | null): LinkNotice | null {
    if (this.serves(address)) {
      return null;
    }
    const path = site !== null && site.hasPath() ? site.pathOf('') : null;
    const rest = path !== null && address.startsWith(path) ? address.slice(path.length) : null;
    if (path !== null && rest !== null && /^([/?#]|$)/.test(rest)) {
      const fix = rest.startsWith('/') ? rest : `/${rest}`;
      if (this.serves(fix)) {
        return { kind: 'pathInLink', line, address, path, fix };
      }
    }
    return { kind: 'unmatchedLink', line, address };
  }

  /** Whether something is served at `address`, read as a browser does, its query and fragment and a trailing `/` aside. */
  private serves(address: string): boolean {
    const decoded = decodedPath(address);
    if (decoded.isErr()) {
      return true;
    }
    const path = decoded.value.length > 1 ? decoded.value.replace(/\/+$/, '') : decoded.value;
    return this.addresses.has(path) || this.folders.some((folder) => path.startsWith(`${folder}/`));
  }
}
