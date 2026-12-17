import { err, ok, Result } from 'neverthrow';
import { isJsonObject, JsonObject } from '../../utils/json-utils.js';
import { stripByteOrderMark } from '../../utils/string-utils.js';
import { PLUGIN_ID_PATTERN } from './plugin-config.js';

export const MCP_FILE_NAME = 'mcp.json';

export const MCP_TRANSPORTS = ['http', 'sse', 'ws'] as const;
export type McpTransport = (typeof MCP_TRANSPORTS)[number];

export const MCP_KINDS = ['docs', 'api', 'other'] as const;
export type McpKind = (typeof MCP_KINDS)[number];

/** What the create route asks about one server; anything further is written into the file by hand. */
export interface McpServer {
  name: string;
  type: McpTransport;
  url: string;
  kind: readonly McpKind[];
  description: string;
}

/** Shaped as the service reports the same thing: a dotted path, or null for the file as a whole, and a predicate. */
export interface McpFinding {
  field: string | null;
  problem: string;
}

const NOT_A_JSON_OBJECT = 'is not a JSON object';

const TRANSPORTS_IN_PROSE = 'http, sse or ws';

const KINDS_IN_PROSE = 'docs, api or other';

/** Said where a field other tools do not have is missing, so a file that works elsewhere does not read as misjudged. */
const WHY_ASKED = 'APIMatic uses it to tell agents when to use the server';

const VARIABLE = /\$\{[^}]+\}/;

const STARTS_WITH_VARIABLE = /^\$\{[^}]+\}/;

const NAMES_A_CREDENTIAL = /^(proxy-)?authorization$|key|token|secret/i;

const isTransport = (value: unknown): value is McpTransport => MCP_TRANSPORTS.includes(value as McpTransport);

const isKind = (value: unknown): value is McpKind => MCP_KINDS.includes(value as McpKind);

function typeProblem(type: unknown): string | undefined {
  if (type === undefined) {
    return `is missing (${TRANSPORTS_IN_PROSE})`;
  }
  return isTransport(type) ? undefined : `is ${JSON.stringify(type)}, which is not one of ${TRANSPORTS_IN_PROSE}`;
}

function kindsOf(kind: unknown): unknown[] {
  if (typeof kind === 'string') {
    return [kind];
  }
  return Array.isArray(kind) ? kind : [];
}

function kindProblem(kind: unknown): string | undefined {
  const kinds = kindsOf(kind);
  if (kinds.length === 0) {
    return `is missing (${KINDS_IN_PROSE}); ${WHY_ASKED}`;
  }
  const unknown = kinds.find((value) => !isKind(value));
  if (unknown !== undefined) {
    return `has an unknown value ${JSON.stringify(unknown)} (${KINDS_IN_PROSE})`;
  }
  const repeated = kinds.find((value, index) => kinds.indexOf(value) !== index);
  return repeated === undefined ? undefined : `repeats ${JSON.stringify(repeated)}`;
}

function urlMissing(url: unknown): string | undefined {
  return typeof url !== 'string' || url.trim() === '' ? 'is missing' : undefined;
}

function serverFindings(name: string, server: unknown): McpFinding[] {
  const field = `mcpServers.${name}`;
  const named = McpServersFile.nameProblem(name);
  const findings: McpFinding[] = named === undefined ? [] : [{ field, problem: named }];
  if (!isJsonObject(server)) {
    return [...findings, { field, problem: NOT_A_JSON_OBJECT }];
  }

  const problems: [string, string | undefined][] = [
    ['type', typeProblem(server.type)],
    ['url', isTransport(server.type) ? McpServersFile.urlProblem(server.url, server.type) : urlMissing(server.url)],
    ['kind', kindProblem(server.kind)],
    ['description', McpServersFile.descriptionProblem(server.description, WHY_ASKED)]
  ];
  for (const [key, problem] of problems) {
    if (problem !== undefined) {
      findings.push({ field: `${field}.${key}`, problem });
    }
  }
  return findings;
}

/** The service is the authority on the file, so this checks by its rules, none stricter, and keeps the rest as written. */
export class McpServersFile {
  private constructor(private readonly root: JsonObject, private readonly servers: JsonObject) {}

  public static parse(text: string): Result<McpServersFile, McpFinding[]> {
    let data: unknown;
    try {
      data = JSON.parse(stripByteOrderMark(text));
    } catch {
      return err([{ field: null, problem: 'is not valid JSON' }]);
    }
    if (!isJsonObject(data)) {
      return err([{ field: null, problem: NOT_A_JSON_OBJECT }]);
    }
    const servers = data.mcpServers;
    if (!isJsonObject(servers) || Object.keys(servers).length === 0) {
      return err([{ field: 'mcpServers', problem: 'is missing or empty' }]);
    }

    const findings = Object.entries(servers).flatMap(([name, server]) => serverFindings(name, server));
    return findings.length > 0 ? err(findings) : ok(new McpServersFile(data, servers));
  }

  public static from(servers: readonly McpServer[]): McpServersFile {
    const entries = servers.map(({ name, ...server }) => [name, server]);
    const mcpServers: JsonObject = Object.fromEntries(entries);
    return new McpServersFile({ mcpServers }, mcpServers);
  }

  /** The same rule as a plugin ID, which the service checks a server's name by. */
  public static nameProblem(name: string): string | undefined {
    return PLUGIN_ID_PATTERN.test(name)
      ? undefined
      : `must be lower-case alphanumeric words separated by single dashes, for example 'acme-docs'`;
  }

  /** A URL that opens with a variable may hold its scheme there, so only literal text is held to one. */
  public static urlProblem(url: unknown, type: McpTransport): string | undefined {
    if (typeof url !== 'string' || url.trim() === '') {
      return 'is missing';
    }
    const scheme = type === 'ws' ? 'wss://' : 'https://';
    const address = url.trim();
    return STARTS_WITH_VARIABLE.test(address) || address.toLowerCase().startsWith(scheme)
      ? undefined
      : `must start with ${scheme}`;
  }

  public static descriptionProblem(description: unknown, whyAsked?: string): string | undefined {
    if (typeof description !== 'string' || description.trim() === '') {
      return whyAsked === undefined ? 'is missing' : `is missing; ${whyAsked}`;
    }
    return /[\r\n]/.test(description.trim()) ? 'must be one line' : undefined;
  }

  public count(): number {
    return Object.keys(this.servers).length;
  }

  /** A warning and no finding: the file is published with the plugin, yet a header may be literal by design. */
  public literalSecrets(): string[] {
    return Object.entries(this.servers).flatMap(([name, server]) => {
      const headers = isJsonObject(server) && isJsonObject(server.headers) ? server.headers : {};
      return Object.entries(headers)
        .filter(
          ([header, value]) => NAMES_A_CREDENTIAL.test(header) && typeof value === 'string' && !VARIABLE.test(value)
        )
        .map(([header]) => `mcpServers.${name}.headers.${header}`);
    });
  }

  public serialize(): string {
    return `${JSON.stringify(this.root, null, 2)}\n`;
  }
}
