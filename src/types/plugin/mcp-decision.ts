import { FilePath } from '../file/filePath.js';
import { McpRead } from './mcp-read.js';
import { McpFinding, McpServersFile } from './mcp-servers-file.js';
import { McpSwitch } from './plugin-config.js';

/** `answered` is what `asks` becomes once the user has said yes, with the servers to ship, or no. */
export type McpDecision =
  | { kind: 'missing'; path: FilePath }
  | { kind: 'invalid'; path: FilePath; findings: readonly McpFinding[] }
  | { kind: 'asks' }
  | { kind: 'answered'; file: McpServersFile | undefined }
  | { kind: 'ships'; file: McpServersFile }
  | { kind: 'ignored'; path: FilePath }
  | { kind: 'none' };

export interface McpRunFacts {
  interactive: boolean;
  selfHosted: boolean;
}

/** A self-hosted engine adds no servers to a plugin, so it is not asked and a file it leaves out goes unsaid. */
export function decideMcp(recorded: McpSwitch, found: McpRead, { interactive, selfHosted }: McpRunFacts): McpDecision {
  if (recorded === 'on') {
    return found.match<McpDecision>({
      missing: (path) => ({ kind: 'missing', path }),
      invalid: (path, findings) => ({ kind: 'invalid', path, findings }),
      valid: (_path, file) => ({ kind: 'ships', file })
    });
  }
  if (recorded === 'unasked' && interactive && !selfHosted) {
    return { kind: 'asks' };
  }
  if (selfHosted) {
    return { kind: 'none' };
  }
  return found.match<McpDecision>({
    missing: () => ({ kind: 'none' }),
    invalid: (path) => ({ kind: 'ignored', path }),
    valid: (path) => ({ kind: 'ignored', path })
  });
}

export function shippedBy(decision: McpDecision): McpServersFile | undefined {
  return decision.kind === 'ships' || decision.kind === 'answered' ? decision.file : undefined;
}
