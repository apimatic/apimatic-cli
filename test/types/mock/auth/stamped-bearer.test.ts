import { expect } from 'chai';
import { expiredDifferences, StampedBearer, stampedBearers } from '../../../../src/types/mock/auth/stamped-bearer.js';
import { Difference } from '../../../../src/types/mock/matching/difference.js';
import { ISSUED_AT, secondsLater, stamped } from '../../../helpers/mock-oauth2.js';

const EXPIRES_AT = secondsLater(3600);
const issues = (token: string): boolean => ['cc-access-token', 'v1.5'].includes(token);
const bearer = (sent: string, bare: string, expiresAt = EXPIRES_AT): StampedBearer => ({ sent, bare, expiresAt });

describe('stampedBearers', () => {
  for (const [title, sent, bare] of [
    ['a stamped token of a server here', `Bearer ${stamped('cc-access-token')}`, 'Bearer cc-access-token'],
    ['the scheme in the letter case it was sent in', `bEARER ${stamped('cc-access-token')}`, 'bEARER cc-access-token'],
    ['a token that holds a dot, with its stamp', `Bearer ${stamped('v1.5')}`, 'Bearer v1.5']
  ] as const) {
    it(`reads ${title}`, () => {
      const read = stampedBearers([sent], issues);

      expect(read).to.deep.equal([bearer(sent, bare)]);
    });
  }

  for (const [title, sent] of [
    ['a token without a stamp', 'Bearer cc-access-token'],
    ['a token that is issued ending as a stamp does', 'Bearer v1.5'],
    ['a stamped token no server here issues', `Bearer ${stamped('pw-access-token')}`],
    ['a stamped token under another scheme', `Token ${stamped('cc-access-token')}`],
    ['a stamped token without a scheme', stamped('cc-access-token')],
    ['a stamped token after two spaces', `Bearer  ${stamped('cc-access-token')}`],
    ['a stamp the mock would not write', 'Bearer cc-access-token.01800003600000'],
    ['an empty value', '']
  ] as const) {
    it(`leaves ${title} as it was sent`, () => {
      const read = stampedBearers([sent], issues);

      expect(read).to.deep.equal([]);
    });
  }

  it('reads each value on its own, in the order sent', () => {
    const first = `Bearer ${stamped('cc-access-token')}`;
    const second = `Bearer ${stamped('v1.5', 60)}`;

    const read = stampedBearers([first, 'Basic dTpw', second], issues);

    expect(read).to.deep.equal([
      bearer(first, 'Bearer cc-access-token'),
      bearer(second, 'Bearer v1.5', secondsLater(60))
    ]);
  });
});

describe('expiredDifferences', () => {
  const sent = `Bearer ${stamped('cc-access-token')}`;
  const tokens = [bearer(sent, 'Bearer cc-access-token')];

  for (const [title, now] of [
    ['when it was issued', ISSUED_AT],
    ['at the moment it expires', EXPIRES_AT],
    ['two seconds after it expires', secondsLater(3602)]
  ] as const) {
    it(`finds nothing wrong with a token used ${title}`, () => {
      const differences = expiredDifferences(tokens, now);

      expect(differences).to.deep.equal([]);
    });
  }

  it('names a token used a millisecond past two seconds after it expires, as sent, with both instants', () => {
    const differences = expiredDifferences(tokens, new Date(secondsLater(3602).getTime() + 1));

    expect(differences).to.deep.equal([
      new Difference(
        'header',
        'Authorization',
        'a token used no later than 2 seconds after it expires',
        `${sent}, which expired at 2027-01-15T09:00:00.000Z and was used at 2027-01-15T09:00:02.001Z`
      )
    ]);
  });

  it('names each expired token and no other', () => {
    const fresh = bearer('Bearer fresh', 'Bearer cc-access-token', secondsLater(7200));
    const stale = bearer('Bearer stale', 'Bearer cc-access-token', secondsLater(60));

    const differences = expiredDifferences([fresh, ...tokens, stale], secondsLater(3700));

    expect(differences.map((difference) => difference.actual.split(',')[0])).to.deep.equal([sent, 'Bearer stale']);
  });
});
