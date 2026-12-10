import { withoutTrailing } from '../../utils/string-utils.js';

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
