import { withoutTrailing } from '../../utils/string-utils.js';
import { STATIC_DIRECTORY_NAME } from '../project-layout.js';

// The browser resolves an address that starts with a slash against some page of the portal; which one does not matter.
const ANY_PAGE = 'https://portal.invalid/';

/**
 * The path a browser asks for at an address into the portal, written in the file served at `from`; null where hosts
 * differ, as on an escaped slash.
 */
export function requestedPath(address: string, from = '/'): string | null {
  try {
    const { pathname } = new URL(address, new URL(from, ANY_PAGE));
    const escapes = pathname.toLowerCase();
    const escapesSlash = escapes.includes('%2f') || escapes.includes('%5c');
    return escapesSlash ? null : withoutTrailing(decodeURIComponent(pathname), '/') || '/';
  } catch {
    return null;
  }
}

/** `address`, written in the file served at `from`, from the portal's root; a stylesheet's own resolve against it. */
export function addressFromRoot(address: string, from: string): string | null {
  try {
    const { pathname, search, hash } = new URL(address, new URL(from, ANY_PAGE));
    return `${pathname}${search}${hash}`;
  } catch {
    return null;
  }
}

/** Where the portal serves a file of `static/` that `address` names from `src`, with the folder in front; else null. */
export function withoutStaticFolder(address: string): string | null {
  const fromSource = address.startsWith('/') ? address.slice(1) : address;
  const served = fromSource.slice(STATIC_DIRECTORY_NAME.length);
  // A file in the folder: `static/` alone names none, and `static-site/` is another folder.
  const namesFile = fromSource.startsWith(STATIC_DIRECTORY_NAME) && served.startsWith('/') && served.length > 1;
  return namesFile ? served : null;
}
