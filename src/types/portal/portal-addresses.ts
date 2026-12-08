import { Result } from 'neverthrow';
import { withoutTrailing } from '../../utils/string-utils.js';
import { STATIC_DIRECTORY_NAME } from '../project-layout.js';
import { SiteAddress } from './config/site-address.js';

// The browser resolves the address against some page of the portal; which one does not change its path.
const ANY_PAGE = 'https://portal.invalid/';

/** The path a browser asks for at an address into the portal: unescaped, its query, fragment and trailing `/` aside. */
export const requestedPath = Result.fromThrowable((address: string) => {
  const { pathname } = new URL(address, ANY_PAGE);
  // A separator to one host and a character to another, so the address is no more read than a broken escape.
  const escapes = pathname.toLowerCase();
  if (escapes.includes('%2f') || escapes.includes('%5c')) {
    throw new URIError(`'${address}' holds an escaped slash`);
  }
  return withoutTrailing(decodeURIComponent(pathname), '/') || '/';
});

/** `address` as it reads without the path the portal is served under, when it was written with that `path`. */
export function withoutSitePath(address: string, site: SiteAddress | null): { path: string; fix: string } | null {
  const path = site?.hasPath() ? site.pathOf('') : '';
  const rest = address.slice(path.length);
  // The path whole: `/docs-old` is not written with `/docs`.
  const endsThere = rest === '' || ['/', '?', '#'].includes(rest.charAt(0));
  if (path === '' || !address.startsWith(path) || !endsThere) {
    return null;
  }
  return { path, fix: rest.startsWith('/') ? rest : `/${rest}` };
}

/** Where the portal serves a file of `static/` that `address` names from `src`, with the folder in front; else null. */
export function withoutStaticFolder(address: string): string | null {
  const fromSource = address.startsWith('/') ? address.slice(1) : address;
  const served = fromSource.slice(STATIC_DIRECTORY_NAME.length);
  // A file in the folder: `static/` alone names none, and `static-site/` is another folder.
  const namesFile = fromSource.startsWith(STATIC_DIRECTORY_NAME) && served.startsWith('/') && served.length > 1;
  return namesFile ? served : null;
}
