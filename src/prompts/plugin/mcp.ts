import { MCP_FILE_NAME, McpFinding } from '../../types/plugin/mcp-servers-file.js';
import { format as f } from '../format.js';

export const MCP_SWITCH = 'plugin.resources.mcp.enabled';

export function mcpFindingSentences(findings: readonly McpFinding[]): string[] {
  return findings.map(({ field, problem }) =>
    field === null ? `${f.var(MCP_FILE_NAME)} ${problem}.` : `${f.var(field)} ${problem}.`
  );
}
