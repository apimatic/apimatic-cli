import { expect } from 'chai';
import { readIssuedToken, writeIssuedToken } from '../../../../src/types/mock/auth/issued-token.js';

describe('an issued access token', () => {
  it('is written as the token, a dot and the milliseconds of its expiry', () => {
    const written = writeIssuedToken({ token: 'cc-access-token', expiresAt: new Date(1_800_003_600_000) });

    expect(written).to.equal('cc-access-token.1800003600000');
  });

  for (const [title, text, token, expiry] of [
    ['a token and its stamp', 'cc-access-token.1800003600000', 'cc-access-token', 1_800_003_600_000],
    ['a token that holds a dot, split at the last one', 'v1.token.1800003600000', 'v1.token', 1_800_003_600_000],
    ['a stamp of zero', 'cc-access-token.0', 'cc-access-token', 0],
    ['a stamp of fifteen digits', 'cc-access-token.999999999999999', 'cc-access-token', 999_999_999_999_999]
  ] as const) {
    it(`reads ${title}`, () => {
      const read = readIssuedToken(text);

      expect(read).to.deep.equal({ token, expiresAt: new Date(expiry) });
    });
  }

  for (const [title, text] of [
    ['a token without a dot', 'cc-access-token'],
    ['a stamp without a token', '.1800003600000'],
    ['a token without a stamp', 'cc-access-token.'],
    ['a stamp that holds a letter', 'cc-access-token.18000036e5'],
    ['a stamp written with a sign', 'cc-access-token.+1800003600000'],
    ['a stamp written with a leading zero', 'cc-access-token.01800003600000'],
    ['a stamp of sixteen digits', 'cc-access-token.1000000000000000'],
    ['no text at all', '']
  ] as const) {
    it(`reads nothing from ${title}`, () => {
      const read = readIssuedToken(text);

      expect(read).to.equal(undefined);
    });
  }
});
