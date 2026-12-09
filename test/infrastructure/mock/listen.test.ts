import { expect } from 'chai';
import { fixedPlace, FREE_PORT, listenAt } from '../../../src/infrastructure/mock/listen.js';
import { ListenHost } from '../../../src/infrastructure/mock/listen-host.js';
import { listenHost } from '../../helpers/mock-http.js';

describe('Listen', () => {
  for (const port of [0, -1, 65536, 4010.5]) {
    it(`refuses ${port} as a fixed port, naming it`, () => {
      const act = () => fixedPlace(ListenHost.localhost, port);

      expect(act).to.throw(RangeError, `A fixed port is 1 to 65535; ${port} is not.`);
    });
  }

  for (const port of [1, 65535]) {
    it(`keeps ${port} as a fixed port`, () => {
      const place = fixedPlace(ListenHost.localhost, port);

      expect(place).to.deep.equal({ kind: 'fixed', host: ListenHost.localhost, port });
    });
  }
});

describe('listenAt', () => {
  for (const host of ['localhost', 'LOCALHOST', 'Localhost']) {
    it(`reads ${host} with port 0 as a free port on localhost`, () => {
      const listen = listenAt(host, 0);

      expect(listen._unsafeUnwrap()).to.equal(FREE_PORT);
    });
  }

  it('reads localhost in any letter case with a port as that port of localhost', () => {
    const listen = listenAt('LocalHost', 4010);

    expect(listen._unsafeUnwrap()).to.deep.equal(fixedPlace(ListenHost.localhost, 4010));
  });

  for (const [host, canonical] of [
    ['127.0.0.1', '127.0.0.1'],
    ['[::1]', '::1'],
    ['2001:DB8::1', '2001:db8::1']
  ]) {
    it(`reads the IP address ${host} with a port as that port of ${canonical}`, () => {
      const listen = listenAt(host, 4010);

      expect(listen._unsafeUnwrap()).to.deep.equal(fixedPlace(listenHost(canonical), 4010));
    });
  }

  for (const host of ['my-machine', 'a/b', '[::1]:80', '127.1', '', ' ', '256.0.0.1']) {
    it(`refuses the host '${host}', which is neither localhost nor an IP address`, () => {
      const listen = listenAt(host, 4010);

      expect(listen._unsafeUnwrapErr()).to.deep.equal({ kind: 'notAnAddress', written: host });
    });
  }

  for (const host of ['fe80::1%eth0', '[fe80::1%1]']) {
    it(`refuses the IPv6 address ${host}, whose zone index no URL can carry`, () => {
      const listen = listenAt(host, 4010);

      expect(listen._unsafeUnwrapErr()).to.deep.equal({ kind: 'zoneIndex', written: host });
    });
  }

  for (const host of ['0.0.0.0', '[::1]']) {
    it(`refuses port 0 on ${host}, since a free port is found on localhost alone`, () => {
      const listen = listenAt(host, 0);

      expect(listen._unsafeUnwrapErr()).to.deep.equal({ kind: 'freePortOffLocalhost', host: listenHost(host) });
    });
  }
});
