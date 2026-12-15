import { Buffer } from 'node:buffer';
import { formDecode } from '../matching/query-string.js';
import { RequestModel } from '../matching/request-model.js';
import { asciiUpperCase } from '../text/ascii.js';
import { decodeBase64 } from '../text/base64.js';
import { Fields } from './fields.js';

const BASIC = 'Basic ';

/** Lists, so the report reads a missing credential as absent and a second one, such as a form secret beside a Basic header, as a value too many. */
export interface ClientAuthentication {
  readonly id: readonly string[];
  readonly secret: readonly string[];
}

/** Two Authorization headers are presented as the id, as a malformed one is, and refused: read as none, they would let the form's credentials through. */
export function clientAuthenticationOf(request: RequestModel, form: Fields): ClientAuthentication {
  const headers = request.header('Authorization');
  if (headers.length === 1 && asciiUpperCase(headers[0]).startsWith(asciiUpperCase(BASIC))) {
    return fromBasic(headers[0], form);
  }
  return headers.length >= 2
    ? { id: headers, secret: [] }
    : { id: form.values('client_id'), secret: form.values('client_secret') };
}

/** A malformed Basic header is presented whole as the id: its payload alone could be the client id, which a grant that needs no secret would accept. */
function fromBasic(header: string, form: Fields): ClientAuthentication {
  const decoded = decodeBase64(header.slice(BASIC.length).trim());
  const credentials = decoded === undefined ? '' : Buffer.from(decoded).toString('utf8');
  const colon = credentials.indexOf(':');
  if (decoded === undefined || colon < 0) {
    return { id: [header], secret: [] };
  }
  // The header's own id may stand in the form once, as RFC 6749 section 3.2.1 lets a client name itself.
  const id = [formDecode(credentials.slice(0, colon))];
  const formIds = form.values('client_id');
  const sameId = formIds.length === 1 && formIds[0] === id[0];
  return {
    id: sameId ? id : [...id, ...formIds],
    secret: [formDecode(credentials.slice(colon + 1)), ...form.values('client_secret')]
  };
}
