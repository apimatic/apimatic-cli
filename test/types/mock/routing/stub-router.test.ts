import { expect } from 'chai';
import { writeJson } from '../../../../src/types/mock/json/json-writer.js';
import { Difference } from '../../../../src/types/mock/matching/difference.js';
import { Verdict } from '../../../../src/types/mock/matching/verdict.js';
import { StubRouter } from '../../../../src/types/mock/routing/stub-router.js';
import { lifetimeOfSeconds } from '../../../../src/types/mock/routing/token-lifetime.js';
import { ISSUED_AT, secondsLater, stamped } from '../../../helpers/mock-oauth2.js';
import { TestRequest } from '../../../helpers/mock-requests.js';
import { errorStub, oauth2Stub, StubFiles, stubsOf, successStub } from '../../../helpers/mock-stubs.js';

const clientCredentials = (path = '/oauth2/token') =>
  TestRequest.post(path).form(['grant_type', 'client_credentials'], ['client_id', 'c'], ['client_secret', 's']).build();

const tokenOf = (verdict: Verdict): string => {
  if (verdict.kind !== 'served' || verdict.response.body.kind !== 'json') {
    throw new Error(`The verdict is ${verdict.kind}, not a served token.`);
  }
  return writeJson(verdict.response.body.json);
};

describe('StubRouter', () => {
  const templateOverTheTokenPath = {
    'a.json': successStub({
      method: 'POST',
      path: '/oauth2/{action}',
      body: '"body": { "any": true }',
      response: '{ "status": 200, "body": { "json": { "active": true } } }'
    }),
    'b.json': oauth2Stub()
  };

  it('lets the OAuth2 server answer its own path before a template stub of an earlier file', () => {
    const router = new StubRouter(stubsOf(templateOverTheTokenPath));

    const verdict = router.decide(clientCredentials(), ISSUED_AT);

    expect(tokenOf(verdict)).to.equal(
      `{"access_token":"${stamped('cc-access-token')}","token_type":"Bearer","expires_in":3600}`
    );
  });

  it('leaves a path no OAuth2 server claims to the stubs', () => {
    const router = new StubRouter(stubsOf(templateOverTheTokenPath));

    const verdict = router.decide(clientCredentials('/oauth2/introspect'), ISSUED_AT);

    expect(verdict.kind).to.equal('matched');
  });

  it("issues each stub's own lifetime unless one is named", () => {
    const router = new StubRouter(stubsOf({ 'a.json': oauth2Stub({ settings: '"expiresIn": 120' }) }));

    const verdict = router.decide(clientCredentials(), ISSUED_AT);

    expect(tokenOf(verdict)).to.include('"expires_in":120');
  });

  for (const path of ['/oauth2/token', '/other/token']) {
    it(`issues the named lifetime from the server at ${path}`, () => {
      const stubs = stubsOf({
        'a.json': oauth2Stub({ name: 'one' }),
        'b.json': oauth2Stub({ name: 'two', tokenPath: '/other/token' })
      });
      const router = new StubRouter(stubs, lifetimeOfSeconds(60));

      const verdict = router.decide(clientCredentials(path), ISSUED_AT);

      expect(tokenOf(verdict)).to.equal(
        `{"access_token":"${stamped('cc-access-token', 60)}","token_type":"Bearer","expires_in":60}`
      );
    });
  }

  it('says that no stubs are loaded when there are none', () => {
    const router = new StubRouter(stubsOf({}));

    const verdict = router.decide(TestRequest.get('/v1/anything').build(), ISSUED_AT);

    expect(verdict.kind).to.equal('noStubs');
  });

  it('names the closest stub when none matches', () => {
    const router = new StubRouter(stubsOf({ 'a.json': successStub({ name: 'only' }) }));

    const verdict = router.decide(TestRequest.get('/v1/y').build(), ISSUED_AT);

    expect(verdict.kind === 'mismatch' && verdict.closest.stub.name).to.equal('only');
  });
});

describe('StubRouter, given an OAuth2 access token', () => {
  const EXPIRED_AT = '2027-01-15T09:00:00.000Z';
  const IN_TIME = 'a token used no later than 2 seconds after it expires';
  const credential = (rule: string) =>
    `"auth": { "anyOf": [ { "oauth2": { "in": "header", "name": "Authorization", ${rule} } } ] }`;
  const guarded = (rule = '"value": "Bearer cc-access-token"', flows?: string): StubFiles => ({
    'a.json': successStub({ name: 'guarded', extraRequest: credential(rule) }),
    'b.json': oauth2Stub({ flows })
  });
  const routerOver = (files: StubFiles = guarded()) => new StubRouter(stubsOf(files));
  const call = (...authorization: string[]) =>
    authorization.reduce((request, value) => request.header('Authorization', value), TestRequest.get('/v1/x')).build();
  const lastOfGrace = secondsLater(3602);
  const pastGrace = new Date(lastOfGrace.getTime() + 1);
  const expired = (sent: string, used = '2027-01-15T09:00:02.001Z') =>
    new Difference(
      'header',
      'Authorization',
      IN_TIME,
      `${sent}, which expired at ${EXPIRED_AT} and was used at ${used}`
    );
  const refused = (...differences: Difference[]): Verdict => ({
    kind: 'rejected',
    what: 'OAuth2 access token',
    differences
  });

  for (const [title, authorization, used] of [
    ['a token as it was issued', `Bearer ${stamped('cc-access-token')}`, ISSUED_AT],
    ['a token in the last millisecond of its grace', `Bearer ${stamped('cc-access-token')}`, lastOfGrace],
    ['a token whose scheme is in lower case', `bearer ${stamped('cc-access-token')}`, ISSUED_AT],
    ['the token without a stamp, however late', 'Bearer cc-access-token', secondsLater(1_000_000_000)],
    ['a token stamped far in the future', 'Bearer cc-access-token.999999999999999', ISSUED_AT]
  ] as const) {
    it(`serves ${title}`, () => {
      const verdict = routerOver().decide(call(authorization), used);

      expect(verdict.kind).to.equal('matched');
    });
  }

  for (const [title, authorization] of [
    ['a token a millisecond past its grace', `Bearer ${stamped('cc-access-token')}`],
    ['an expired token whose scheme is in upper case', `BEARER ${stamped('cc-access-token')}`]
  ] as const) {
    it(`refuses ${title}, saying when it expired and when it was used`, () => {
      const verdict = routerOver().decide(call(authorization), pastGrace);

      expect(verdict).to.deep.equal(refused(expired(authorization)));
    });
  }

  it('refuses an expired token on a stub that asks for no credential', () => {
    const router = routerOver({ 'a.json': successStub(), 'b.json': oauth2Stub() });

    const verdict = router.decide(call(`Bearer ${stamped('cc-access-token')}`), pastGrace);

    expect(verdict.kind).to.equal('rejected');
  });

  it('refuses an expired token before an error stub that was asked for', () => {
    const router = routerOver({ 'a.json': errorStub({ path: '/v1/x' }), 'b.json': oauth2Stub() });
    const request = TestRequest.get('/v1/x').bearer(stamped('cc-access-token')).prefer('code=404').build();

    const verdict = router.decide(request, pastGrace);

    expect(verdict.kind).to.equal('rejected');
  });

  it('refuses the expired one of two Authorization headers, and names it alone', () => {
    const fresh = `Bearer ${stamped('cc-access-token', 7200)}`;
    const stale = `Bearer ${stamped('cc-access-token')}`;

    const verdict = routerOver().decide(call(fresh, stale), pastGrace);

    expect(verdict).to.deep.equal(refused(expired(stale)));
  });

  it('leaves two Authorization headers that have not expired to the stub, which reports both as sent', () => {
    const first = `Bearer ${stamped('cc-access-token')}`;
    const second = `Bearer ${stamped('cc-access-token', 7200)}`;

    const verdict = routerOver().decide(call(first, second), ISSUED_AT);

    expect(verdict.kind === 'mismatch' && verdict.closest.differences).to.deep.equal([
      new Difference('auth', 'oauth2', 'header Authorization: Bearer cc-access-token', `${first} & ${second}`)
    ]);
  });

  it('reports a token in time as it was sent when the stub asks for another one', () => {
    const router = routerOver(guarded('"value": "Bearer pw-access-token"', '"clientCredentials": {}, "password": {}'));
    const sent = `Bearer ${stamped('cc-access-token')}`;

    const verdict = router.decide(call(sent), ISSUED_AT);

    expect(verdict.kind === 'mismatch' && verdict.closest.differences).to.deep.equal([
      new Difference('auth', 'oauth2', 'header Authorization: Bearer pw-access-token', sent)
    ]);
  });

  for (const [title, authorization] of [
    ['under a scheme that is not Bearer', `Token ${stamped('cc-access-token')}`],
    ['that no server here issues', `Bearer ${stamped('partner-access-token')}`],
    ['whose stamp is not as the mock writes it', 'Bearer cc-access-token.01800003600000']
  ] as const) {
    it(`leaves an expired token ${title} to the stubs`, () => {
      const verdict = routerOver().decide(call(authorization), pastGrace);

      expect(verdict.kind).to.equal('mismatch');
    });
  }

  it("serves a stub's own token that ends as a stamp does, since it is issued so", () => {
    const router = routerOver(guarded('"value": "Bearer v1.5"', '"clientCredentials": { "accessToken": "v1.5" }'));

    const verdict = router.decide(call('Bearer v1.5'), pastGrace);

    expect(verdict.kind).to.equal('matched');
  });

  describe('of the authorization code flow', () => {
    const numbered = () =>
      routerOver(
        guarded(
          '"startsWith": "Bearer ac-access-token-"',
          '"authorizationCode": { "authorizePath": "/oauth2/authorize" }'
        )
      );
    const sent = `Bearer ${stamped('ac-access-token-2')}`;

    it('serves a numbered token in time', () => {
      const verdict = numbered().decide(call(sent), lastOfGrace);

      expect(verdict.kind).to.equal('matched');
    });

    it('refuses a numbered token past its grace, which the prefix alone would let through', () => {
      const verdict = numbered().decide(call(sent), pastGrace);

      expect(verdict).to.deep.equal(refused(expired(sent)));
    });
  });

  describe('of two servers that issue one token for 60 and 3600 seconds', () => {
    const both = (): StubFiles => ({
      ...guarded(),
      'b.json': oauth2Stub({ name: 'short', settings: '"expiresIn": 60' }),
      'c.json': oauth2Stub({ name: 'long', tokenPath: '/other/token' })
    });
    const issuedAt = (router: StubRouter, path: string): string =>
      JSON.parse(tokenOf(router.decide(clientCredentials(path), ISSUED_AT))).access_token;

    for (const [path, outcome] of [
      ['/oauth2/token', 'rejected'],
      ['/other/token', 'matched']
    ] as const) {
      it(`has the token of ${path} ${outcome} 100 seconds later, each by its own stamp`, () => {
        const router = routerOver(both());
        const token = issuedAt(router, path);

        const verdict = router.decide(call(`Bearer ${token}`), secondsLater(100));

        expect(verdict.kind).to.equal(outcome);
      });
    }
  });

  it('serves a token it issued for the longest lifetime there is', () => {
    const router = new StubRouter(stubsOf(guarded()), lifetimeOfSeconds(2_147_483_647));
    const token: string = JSON.parse(tokenOf(router.decide(clientCredentials(), ISSUED_AT))).access_token;

    const verdict = router.decide(call(`Bearer ${token}`), ISSUED_AT);

    expect(verdict.kind).to.equal('matched');
  });

  it('lets the OAuth2 server answer a request to its own path, whatever token it carries', () => {
    const request = TestRequest.post('/oauth2/token')
      .form(['grant_type', 'client_credentials'], ['client_id', 'c'], ['client_secret', 's'])
      .bearer(stamped('cc-access-token'))
      .build();

    const verdict = routerOver().decide(request, pastGrace);

    expect(verdict.kind).to.equal('served');
  });
});
