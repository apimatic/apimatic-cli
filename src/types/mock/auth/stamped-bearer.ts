import { Difference } from '../matching/difference.js';
import { equalsIgnoringAsciiCase } from '../text/ascii.js';
import { readIssuedToken } from './issued-token.js';

/** A client starts counting when the token arrives, later than it was issued, and may count in whole seconds. */
export const EXPIRY_GRACE_SECONDS = 2;

export const ACCESS_TOKEN = 'OAuth2 access token';

/** An Authorization value whose token one of the mock's OAuth2 servers issued, stamp and all. */
export interface StampedBearer {
  readonly sent: string;
  /** What a stub's credential rule is compared with: the scheme as sent, then the token without its stamp. */
  readonly bare: string;
  readonly expiresAt: Date;
}

/** A token issued without a stamp is none of these, so one a test configures itself never expires; neither is one no server here issues. */
export function stampedBearers(authorization: readonly string[], issues: (token: string) => boolean): StampedBearer[] {
  return authorization.flatMap((sent) => {
    const space = sent.indexOf(' ');
    const scheme = sent.slice(0, Math.max(space, 0));
    const token = sent.slice(space + 1);
    const issued = equalsIgnoringAsciiCase(scheme, 'Bearer') && !issues(token) ? readIssuedToken(token) : undefined;
    return issued !== undefined && issues(issued.token)
      ? [{ sent, bare: `${scheme} ${issued.token}`, expiresAt: issued.expiresAt }]
      : [];
  });
}

export function expiredDifferences(bearers: readonly StampedBearer[], now: Date): Difference[] {
  return bearers
    .filter(({ expiresAt }) => now.getTime() > expiresAt.getTime() + EXPIRY_GRACE_SECONDS * 1000)
    .map(
      ({ sent, expiresAt }) =>
        new Difference(
          'header',
          'Authorization',
          `a token used no later than ${EXPIRY_GRACE_SECONDS} seconds after it expires`,
          `${sent}, which expired at ${expiresAt.toISOString()} and was used at ${now.toISOString()}`
        )
    );
}
