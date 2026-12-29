import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';
import { FilePath } from '../../types/file/filePath.js';
import { MCP_FILE_NAME, McpFinding } from '../../types/plugin/mcp-servers-file.js';
import { format as f } from '../format.js';

export const MCP_SWITCH = 'plugin.resources.mcp.enabled';

export const MCP_NOT_IN_PLUGIN =
  `The generated plugin does not include your MCP servers. ` +
  `The APIMatic engine that generated it does not support MCP servers yet. ` +
  `If you run a self-hosted engine, update it to the latest version and run this command again. ` +
  `Your ${f.var(MCP_FILE_NAME)} and settings were not changed.`;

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
  const found =
    `Your ${f.var(MCP_FILE_NAME)} has what looks like a password or key written in plain text. ` +
    `Anyone who gets the plugin can read it.`;
  // The variable is read where the plugin is installed, so the guidance is for the author's users too.
  const guidance =
    `Use an environment variable instead: a named value that is kept on a computer and not in the file. ` +
    `Write its name in the file, such as ${f.var('${API_KEY}')}, where the password or key was. ` +
    `Each person who installs the plugin sets ${f.var('API_KEY')} to their own key on their computer, ` +
    `and their AI assistant fills it in when it connects. ` +
    `To set one, define it in the terminal or in the system's environment settings before starting the AI assistant. ` +
    `Tell your users which variables to set.`;
  const replace = 'Replace each value below:';
  return [found, guidance, replace, ...fields.map((field) => f.var(field))].join('\n');
}
