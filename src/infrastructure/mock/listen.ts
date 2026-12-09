import { err, ok, Result } from 'neverthrow';
import { ListenHost } from './listen-host.js';

const MAX_PORT = 65_535;

/** A host and port to bind as given. */
export interface FixedPlace {
  readonly kind: 'fixed';
  readonly host: ListenHost;
  readonly port: number;
}

/** A free port is found on localhost only, so "another host on a free port" is not a value of this type. */
export type Listen = { readonly kind: 'freePort' } | FixedPlace;

export const FREE_PORT: Listen = { kind: 'freePort' };

/** Port 0 would let the system choose, which on a host other than localhost is no place a caller named; a free port is `FREE_PORT`. */
export function fixedPlace(host: ListenHost, port: number): FixedPlace {
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new RangeError(`A fixed port is 1 to ${MAX_PORT}; ${port} is not. Use FREE_PORT for a free one.`);
  }
  return { kind: 'fixed', host, port };
}

/** The place a host and a port name together, as the command's flags give them. */
export function listenAt(written: string, port: number): Result<Listen, string> {
  const host = ListenHost.parse(written);
  if (host.isErr()) {
    return err(
      host.error === 'zoneIndex'
        ? `'${written}' has a zone index, which the mock's URL could not carry; give an IPv6 address without one.`
        : `'${written}' is neither localhost nor an IP address.`
    );
  }
  if (host.value === ListenHost.localhost) {
    return ok(port === 0 ? FREE_PORT : fixedPlace(host.value, port));
  }
  return port === 0
    ? err(`The host ${host.value} needs a port other than 0: a free port is found on localhost alone.`)
    : ok(fixedPlace(host.value, port));
}

/** How a start-up message names the place: the origin when it is fixed, otherwise the fact that any free port would have done. */
export function describeListen(listen: Listen): string {
  return listen.kind === 'fixed' ? listen.host.origin(listen.port) : 'a free port on localhost';
}
