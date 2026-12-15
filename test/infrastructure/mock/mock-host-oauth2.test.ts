import { expect } from 'chai';
import { lifetimeOfSeconds } from '../../../src/types/mock/routing/token-lifetime.js';
import { mockOver, placesOf, tempMocks } from '../../helpers/mock-http.js';
import { clientCredentialsToken, ISSUED_AT, oauth2, secondsLater, stamped } from '../../helpers/mock-oauth2.js';
import { ledger, sampleRequests, TestRequest } from '../../helpers/mock-requests.js';
import { sampleFiles } from '../../helpers/mock-sample.js';
import { oauth2Stub, successStub } from '../../helpers/mock-stubs.js';

const minimalClientCredentials = (path = '/oauth2/token') =>
  TestRequest.post(path).form(['grant_type', 'client_credentials'], ['client_id', 'c'], ['client_secret', 's']);

describe('the OAuth2 authorization server over HTTP, on the sample stubs', () => {
  const issuedAt = { now: () => ISSUED_AT };
  const mock = mockOver(sampleFiles, issuedAt);
  const temp = tempMocks();

  describe('the authorize endpoint', () => {
    it('redirects a valid request with 302, the code and the state', async () => {
      const response = await mock().send(oauth2.authorize());

      const location = response.header('Location');
      expect([
        response.status,
        location.startsWith('http://localhost/callback?code=ac-code.'),
        location.endsWith('&state=s1')
      ]).to.deep.equal([302, true, true]);
    });

    it('echoes a redirect URI that holds the {{origin}} placeholder as sent, since only a stub resolves it', async () => {
      const response = await mock().send(oauth2.authorize('redirect_uri', 'http://localhost/{{origin}}/cb'));

      expect(response.header('Location').startsWith('http://localhost/{{origin}}/cb?code=ac-code.')).to.equal(true);
    });

    it('redirects an implicit request with the token in the fragment', async () => {
      const response = await mock().send(oauth2.authorizeImplicit());

      expect([response.status, oauth2.tokenIn(response.header('Location'))]).to.deep.equal([
        302,
        stamped(ledger.implicitToken)
      ]);
    });
  });

  describe('the token endpoint', () => {
    it('exchanges the code of the redirect for tokens, with no-store and no-cache', async () => {
      const consent = await mock().send(oauth2.authorize());

      const response = await mock().send(oauth2.exchange(oauth2.codeIn(consent.header('Location'))));

      expect([
        response.status,
        response.header('Content-Type'),
        response.header('Cache-Control'),
        response.header('Pragma'),
        response.text()
      ]).to.deep.equal([
        200,
        'application/json',
        'no-store',
        'no-cache',
        `{"access_token":"${stamped(
          'ac-access-token-1'
        )}","token_type":"Bearer","expires_in":3600,"refresh_token":"ac-refresh-token-1","scope":"ledger:write audit:read"}`
      ]);
    });

    it('issues the next numbered pair for a refresh token', async () => {
      const response = await mock().send(oauth2.refresh('ac-refresh-token-1'));

      expect(response.text()).to.equal(
        `{"access_token":"${stamped(
          'ac-access-token-2'
        )}","token_type":"Bearer","expires_in":3600,"refresh_token":"ac-refresh-token-2"}`
      );
    });

    it('issues the password token for the password grant', async () => {
      const response = await mock().send(oauth2.password());

      expect(response.expectJson(200).access_token).to.equal(stamped(ledger.passwordToken));
    });

    it('answers a wrong secret with the 418 report, never an RFC 6749 error body', async () => {
      const request = oauth2.token(
        ['grant_type', 'client_credentials'],
        ['client_id', ledger.clientId],
        ['client_secret', 'nope']
      );

      const response = await mock().send(request);

      expect([response.status, response.header('X-Mock-Mismatch'), response.json().title]).to.deep.equal([
        418,
        'OAuth2 token request rejected: auth client_secret: expected test-client-secret, got nope',
        'OAuth2 token request rejected'
      ]);
    });

    it('is not reached by a path that holds its slash encoded, which is one segment', async () => {
      const request = TestRequest.post('/oauth2%2Ftoken').form(
        ['grant_type', 'client_credentials'],
        ['client_id', ledger.clientId],
        ['client_secret', ledger.clientSecret]
      );

      const response = await mock().send(request);

      expect(response.expectJson(418).request).to.equal('POST /oauth2%2Ftoken');
    });
  });

  describe('a second server', () => {
    it('issues its own token on its own path', async () => {
      const response = await mock().send(oauth2.partnerClientCredentials());

      expect(response.expectJson(200).access_token).to.equal(stamped(ledger.partnerToken));
    });

    it('is not the first: its client on the main path answers 418 naming the client', async () => {
      const request = oauth2.token(
        ['grant_type', 'client_credentials'],
        ['client_id', ledger.partnerClientId],
        ['client_secret', ledger.clientSecret]
      );

      const response = await mock().send(request);

      expect(placesOf(response.expectMismatch())).to.include('auth client_id');
    });
  });

  describe('beside the stubs', () => {
    it('answers its own path before a template stub of an earlier file that also matches it', async () => {
      const stubs = await temp.start(
        {
          'a.json': successStub({
            method: 'POST',
            path: '/oauth2/{action}',
            body: '"body": { "any": true }',
            response: '{ "status": 200, "body": { "json": { "active": true } } }'
          }),
          'b.json': oauth2Stub()
        },
        issuedAt
      );

      const response = await stubs.send(minimalClientCredentials());

      expect(response.text()).to.equal(
        `{"access_token":"${stamped('cc-access-token')}","token_type":"Bearer","expires_in":3600}`
      );
    });
  });

  describe('a token lifetime the host is given', () => {
    for (const path of ['/oauth2/token', '/other/token']) {
      it(`replaces expires_in on the server at ${path}`, async () => {
        const stubs = await temp.start(
          { 'a.json': oauth2Stub({ name: 'one' }), 'b.json': oauth2Stub({ name: 'two', tokenPath: '/other/token' }) },
          { tokenLifetime: lifetimeOfSeconds(60), ...issuedAt }
        );

        const response = await stubs.send(minimalClientCredentials(path));

        expect(response.text()).to.equal(
          `{"access_token":"${stamped('cc-access-token', 60)}","token_type":"Bearer","expires_in":60}`
        );
      });
    }
  });

  describe('an access token it issued', () => {
    /** A mock whose clock stands at the issue of a client credentials token, then at `used`. */
    const tokenUsedAt = async (used: Date) => {
      let now = ISSUED_AT;
      const stubs = await temp.start(sampleFiles, { now: () => now });
      const token = await clientCredentialsToken(stubs);
      now = used;
      return { stubs, token };
    };

    it('is served, at the end of its grace, the operation whose stub asks for the token without a stamp', async () => {
      const { stubs, token } = await tokenUsedAt(secondsLater(3602));

      const response = await stubs.send(sampleRequests.createAccount({ token }));

      expect(response.status).to.equal(201);
    });

    it('is answered 418 past its grace, saying when it expired and when it was used', async () => {
      const { stubs, token } = await tokenUsedAt(secondsLater(3610));

      const response = await stubs.send(sampleRequests.createAccount({ token }));

      const expired = `header Authorization: expected a token used no later than 2 seconds after it expires, got Bearer ${token}, which expired at 2027-01-15T09:00:00.000Z and was used at 2027-01-15T09:00:10.000Z`;
      expect([
        response.status,
        response.header('X-Mock-Mismatch'),
        response.json().title,
        response.json().detail
      ]).to.deep.equal([
        418,
        `OAuth2 access token rejected: ${expired}`,
        'OAuth2 access token rejected',
        'The OAuth2 access token has 1 problem(s).'
      ]);
    });

    it('never expires without its stamp, as a test that configures the token itself sends it', async () => {
      const { stubs } = await tokenUsedAt(secondsLater(1_000_000_000));

      const response = await stubs.send(sampleRequests.createAccount());

      expect(response.status).to.equal(201);
    });

    it("is judged by the system's clock when the host is given none", async () => {
      const stubs = await temp.start(sampleFiles);
      const stale = `${ledger.clientCredentialsToken}.${Date.now() - 60_000}`;

      const response = await stubs.send(sampleRequests.createAccount({ token: stale }));

      expect(response.status).to.equal(418);
    });

    it("is stamped by the system's clock when the host is given none", async () => {
      const stubs = await temp.start(sampleFiles);
      const before = Date.now();

      const token = await clientCredentialsToken(stubs);

      const stamp = Number(token.slice(token.lastIndexOf('.') + 1));
      expect([stamp >= before + 3_600_000, stamp <= Date.now() + 3_600_000]).to.deep.equal([true, true]);
    });
  });
});
