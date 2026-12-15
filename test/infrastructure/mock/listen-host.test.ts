import { expect } from 'chai';
import { ListenHost } from '../../../src/infrastructure/mock/listen-host.js';
import { listenHost } from '../../helpers/mock-http.js';

describe('ListenHost', () => {
  for (const written of ['localhost', 'LOCALHOST', 'Localhost']) {
    it(`reads ${written} as localhost, in any letter case`, () => {
      const host = ListenHost.parse(written);

      expect(host._unsafeUnwrap()).to.equal(ListenHost.localhost);
    });
  }

  const addresses: [string, string][] = [
    ['127.0.0.1', '127.0.0.1'],
    ['[127.0.0.1]', '127.0.0.1'],
    ['0.0.0.0', '0.0.0.0'],
    ['::1', '::1'],
    ['[::1]', '::1'],
    ['0:0:0:0:0:0:0:1', '::1'],
    ['2001:DB8::1', '2001:db8::1']
  ];

  for (const [written, canonical] of addresses) {
    it(`reads the IP address ${written} in its canonical spelling, ${canonical}, without brackets`, () => {
      const host = listenHost(written);

      expect(String(host)).to.equal(canonical);
    });
  }

  for (const written of ['my-machine', 'a/b', '[::1]:80', '127.1', '', ' ', '256.0.0.1', '[::1', '::1]']) {
    it(`refuses '${written}', which is neither localhost nor an IP address`, () => {
      const host = ListenHost.parse(written);

      expect(host._unsafeUnwrapErr()).to.equal('notAnAddress');
    });
  }

  for (const written of ['fe80::1%eth0', '[fe80::1%1]']) {
    it(`refuses the IPv6 address ${written}, whose zone index no URL can carry`, () => {
      const host = ListenHost.parse(written);

      expect(host._unsafeUnwrapErr()).to.equal('zoneIndex');
    });
  }

  const origins: [string, string][] = [
    ['localhost', 'http://localhost:4010'],
    ['127.0.0.1', 'http://127.0.0.1:4010'],
    ['::1', 'http://[::1]:4010'],
    ['[::1]', 'http://[::1]:4010'],
    ['2001:DB8::1', 'http://[2001:db8::1]:4010']
  ];

  for (const [written, origin] of origins) {
    it(`writes the origin of ${written} as ${origin}, so a harness can read its port`, () => {
      const host = listenHost(written);

      expect(host.origin(4010)).to.equal(origin);
    });
  }

  it('writes an authority with the brackets an IPv6 address needs before its port', () => {
    const authorities = ['127.0.0.1', '::1'].map((written) => listenHost(written).authority(4010));

    expect(authorities).to.deep.equal(['127.0.0.1:4010', '[::1]:4010']);
  });

  it('binds localhost as both loopbacks, the IPv6 one only where the machine has it', () => {
    const bound = ListenHost.localhost.addresses().map(({ address, required }) => [String(address), required]);

    expect(bound).to.deep.equal([
      ['127.0.0.1', true],
      ['::1', false]
    ]);
  });

  for (const written of ['127.0.0.1', '0.0.0.0', '::1']) {
    it(`binds ${written} as that address alone`, () => {
      const bound = listenHost(written)
        .addresses()
        .map(({ address, required }) => [String(address), required]);

      expect(bound).to.deep.equal([[written, true]]);
    });
  }

  const probes: [string, string][] = [
    ['0.0.0.0', '127.0.0.1'],
    ['::', '::1'],
    ['0:0:0:0:0:0:0:0', '::1'],
    ['192.0.2.1', '192.0.2.1'],
    ['::1', '::1']
  ];

  for (const [written, loopback] of probes) {
    it(`is reached through ${loopback} when it is ${written}, since every interface answers on its loopback`, () => {
      const probed = listenHost(written).reachedThrough();

      expect(String(probed)).to.equal(loopback);
    });
  }
});
