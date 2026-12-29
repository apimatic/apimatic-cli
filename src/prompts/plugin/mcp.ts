import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';
import { FilePath } from '../../types/file/filePath.js';
import { MCP_FILE_NAME, McpFinding } from '../../types/plugin/mcp-servers-file.js';
import { format as f } from '../format.js';

export const MCP_SWITCH = 'plugin.resources.mcp.enabled';

export const MCP_NOT_IN_PLUGIN =
  'Your MCP servers were not added to the plugin. The APIMatic engine that generated it does not support ' +
  'MCP servers yet. If you run a self-hosted engine, upgrade it.';

export function mcpFindingSentences(findings: readonly McpFinding[]): string[] {
  return findings.map(({ field, problem }) =>
    field === null ? `${f.var(MCP_FILE_NAME)} ${problem}.` : `${f.var(field)} ${problem}.`
  );
}

export function mcpFileMissingError(path: FilePath): string {
  const config = f.var(APIMATIC_CONFIG_FILE_NAME);
  return (
    `MCP servers are turned on in ${config}, but ${f.var(MCP_FILE_NAME)} was not found at ${f.path(path)}. ` +
    `To include your MCP servers, add the file there. ` +
    `To leave them out, set ${f.var(MCP_SWITCH)} to false in ${config}.`
  );
}

export function literalSecretsWarning(fields: readonly string[]): string {
  const message =
    `Your ${f.var(MCP_FILE_NAME)} has what looks like a password or key written in plain text. ` +
    `Anyone who gets the plugin can read it. ` +
    `Replace each value below with an environment variable, such as ${f.var('${API_KEY}')}:`;
  return [message, ...fields.map((field) => f.var(field))].join('\n');
}
