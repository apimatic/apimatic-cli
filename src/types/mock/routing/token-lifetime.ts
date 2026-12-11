/** Each oauth2 stub's own `expiresIn`, or the seconds `--token-ttl` names, which replace it on every server. */
export type TokenLifetime = { readonly kind: 'fromStub' } | { readonly kind: 'seconds'; readonly value: number };

export const LIFETIME_FROM_STUB: TokenLifetime = { kind: 'fromStub' };

/** The most an oauth2 stub's own `expiresIn` may be; a token that lives longer would carry a stamp past what one is read as. */
export const MAX_LIFETIME_SECONDS = 2_147_483_647;

/** A lifetime below 1 would reach the client as `expires_in`, and client libraries disagree on what 0 or a negative one means. */
export function lifetimeOfSeconds(value: number): TokenLifetime {
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIFETIME_SECONDS) {
    throw new RangeError(
      `A token lifetime is a whole number of seconds from 1 to ${MAX_LIFETIME_SECONDS}; ${value} is not.`
    );
  }
  return { kind: 'seconds', value };
}

export function lifetimeOr(lifetime: TokenLifetime, stubsOwn: number): number {
  return lifetime.kind === 'seconds' ? lifetime.value : stubsOwn;
}
