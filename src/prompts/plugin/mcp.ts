import { MCP_FILE_NAME, McpFinding } from '../../types/plugin/mcp-servers-file.js';
import { format as f } from '../format.js';

export const MCP_SWITCH = 'plugin.resources.mcp.enabled';

export function mcpFindingSentences(findings: readonly McpFinding[]): string[] {
  return findings.map(({ field, problem }) =>
    field === null ? `${f.var(MCP_FILE_NAME)} ${problem}.` : `${f.var(field)} ${problem}.`
  );
}

export function literalSecretsWarning(fields: readonly string[], publishedWith: string): string {
  const message =
    `These settings hold a literal value, which is published with ${publishedWith}. ` +
    `Use an environment variable such as ${f.var('${API_KEY}')} to keep a secret out of it:`;
  return [message, ...fields.map((field) => f.var(field))].join('\n');
}
