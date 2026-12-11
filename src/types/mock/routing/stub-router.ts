import { OAuth2Server } from '../auth/oauth2-server.js';
import { ACCESS_TOKEN, expiredDifferences, stampedBearers } from '../auth/stamped-bearer.js';
import { RequestModel } from '../matching/request-model.js';
import { Verdict, verdictOf } from '../matching/verdict.js';
import { EndpointStub, StubSet } from '../stub-format/stub.js';
import { LIFETIME_FROM_STUB, lifetimeOr, TokenLifetime } from './token-lifetime.js';

/** The host routes nothing itself, so what the HTTP server does is what the tests of the matcher and of the OAuth2 server verify. */
export class StubRouter {
  private readonly endpoints: readonly EndpointStub[];
  /** In file order; the loader guarantees that no two claim a path, so the first to answer is the only one that would. */
  private readonly servers: readonly OAuth2Server[];

  public constructor(stubs: StubSet, lifetime: TokenLifetime = LIFETIME_FROM_STUB) {
    this.endpoints = stubs.endpoints;
    this.servers = stubs.oauth2Servers.map(
      ({ settings }) => new OAuth2Server({ ...settings, expiresIn: lifetimeOr(lifetime, settings.expiresIn) })
    );
  }

  /** The OAuth2 servers speak first for their own paths, whatever the method or the file order. An expired token is refused before any stub is looked at, since no stub is the reason; every other request is matched against the stubs. */
  public decide(request: RequestModel, now: Date): Verdict {
    for (const server of this.servers) {
      const verdict = server.answer(request, now);
      if (verdict !== undefined) {
        return verdict;
      }
    }
    const bearers = stampedBearers(request.header('Authorization'), (token) =>
      this.servers.some((server) => server.issues(token))
    );
    const expired = expiredDifferences(bearers, now);
    if (expired.length > 0) {
      return { kind: 'rejected', what: ACCESS_TOKEN, differences: expired };
    }
    const read = new Map(bearers.map(({ sent, bare }) => [sent, bare]));
    return verdictOf(this.endpoints, bearers.length === 0 ? request : request.withCredentialsRead(read));
  }
}
