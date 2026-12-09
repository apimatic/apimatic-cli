import { isIP } from 'node:net';
import { URL } from 'node:url';
import { err, ok, Result } from 'neverthrow';

export const LOCALHOST = 'localhost';

export type ListenHostProblem = 'zoneIndex' | 'notAnAddress';

/** An address to bind; one a machine may lack (the IPv6 loopback in a container) is skipped rather than refused. */
export interface BindAddress {
  readonly address: ListenHost;
  readonly required: boolean;
}

/** localhost or an IP address in its canonical spelling: any other name would be bound wherever it happens to resolve. */
export class ListenHost {
  public static readonly localhost = new ListenHost(LOCALHOST, LOCALHOST);
  private static readonly ipv4Loopback = new ListenHost('127.0.0.1', '127.0.0.1');
  private static readonly ipv6Loopback = new ListenHost('::1', '[::1]');

  private constructor(private readonly address: string, private readonly inUrl: string) {}

  /** `isIP` says what an address is and `URL` only spells it: on its own `URL` takes `[::1]:80`, `127.1` and `a/b`. */
  public static parse(written: string): Result<ListenHost, ListenHostProblem> {
    if (written.toLowerCase() === LOCALHOST) {
      return ok(ListenHost.localhost);
    }
    const address = written.startsWith('[') && written.endsWith(']') ? written.slice(1, -1) : written;
    const family = isIP(address);
    if (family === 0) {
      return err('notAnAddress');
    }
    // The WHATWG URL parser refuses a zone index, so the origin printed for a harness could not name the address.
    if (address.includes('%')) {
      return err('zoneIndex');
    }
    const { hostname } = new URL(family === 6 ? `http://[${address}]` : `http://${address}`);
    return ok(new ListenHost(family === 6 ? hostname.slice(1, -1) : hostname, hostname));
  }

  /** `localhost` is both loopbacks on one port, since a client may resolve the name to either. */
  public addresses(): BindAddress[] {
    return this === ListenHost.localhost
      ? [
          { address: ListenHost.ipv4Loopback, required: true },
          { address: ListenHost.ipv6Loopback, required: false }
        ]
      : [{ address: this, required: true }];
  }

  /** A listener on every interface is reached through the loopback of its family. */
  public reachedThrough(): ListenHost {
    if (this.address === '0.0.0.0') {
      return ListenHost.ipv4Loopback;
    }
    return this.address === '::' ? ListenHost.ipv6Loopback : this;
  }

  /** An IPv6 literal goes in brackets (RFC 3986 section 3.2.2): a harness cannot read the port of ::1:4010. */
  public authority(port: number): string {
    return `${this.inUrl}:${port}`;
  }

  public origin(port: number): string {
    return `http://${this.authority(port)}`;
  }

  /** Without brackets, which is how `server.listen` and `net.connect` take an address. */
  public toString(): string {
    return this.address;
  }
}
