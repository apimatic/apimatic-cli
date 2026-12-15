import { isAllDigits } from '../text/characters.js';

const SEPARATOR = '.';
/** As many digits as a count of milliseconds a `Date` can hold may have. */
const MAX_STAMP_DIGITS = 15;

/** Carried by the access token so that the mock keeps no record of what it issued: the token itself says when it expires. */
export interface IssuedToken {
  readonly token: string;
  readonly expiresAt: Date;
}

export function writeIssuedToken(issued: IssuedToken): string {
  return `${issued.token}${SEPARATOR}${issued.expiresAt.getTime()}`;
}

/** Split at the last separator, since a stub's own token may hold one; only a stamp spelled as this server writes it counts. */
export function readIssuedToken(text: string): IssuedToken | undefined {
  const at = text.lastIndexOf(SEPARATOR);
  const stamp = text.slice(at + 1);
  const isWritten = isAllDigits(stamp) && stamp.length <= MAX_STAMP_DIGITS && String(Number(stamp)) === stamp;
  return at > 0 && isWritten ? { token: text.slice(0, at), expiresAt: new Date(Number(stamp)) } : undefined;
}
