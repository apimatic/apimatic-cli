import { FilePath } from '../file/filePath.js';
import { McpRead } from './mcp-read.js';
import { McpFinding, McpServersFile } from './mcp-servers-file.js';
import { McpSwitch } from './plugin-config.js';

/** `deferred` is a yes given up on before a file was in place: nothing is recorded, so the next run asks again. */
export type McpAnswer = { kind: 'added'; file: McpServersFile } | { kind: 'declined' } | { kind: 'deferred' };

/** An answer is what `asks` becomes once the question has been put. */
export type McpDecision =
  | McpAnswer
  | { kind: 'missing'; path: FilePath }
  | { kind: 'invalid'; path: FilePath; findings: readonly McpFinding[] }
  | { kind: 'asks' }
  | { kind: 'ships'; file: McpServersFile }
  | { kind: 'ignored'; path: FilePath }
  | { kind: 'leftOut' }
  | { kind: 'none' };

export interface McpRunFacts {
  interactive: boolean;
  selfHosted: boolean;
}

/** A self-hosted engine reads no resources, so the file is not checked for it, and nothing is asked. */
export function decideMcp(recorded: McpSwitch, found: McpRead, { interactive, selfHosted }: McpRunFacts): McpDecision {
  if (selfHosted) {
    return recorded === 'on' ? { kind: 'leftOut' } : { kind: 'none' };
  }
  if (recorded === 'on') {
    return found.match<McpDecision>({
      missing: (path) => ({ kind: 'missing', path }),
      invalid: (path, findings) => ({ kind: 'invalid', path, findings }),
      valid: (_path, file) => ({ kind: 'ships', file })
    });
  }
  if (recorded === 'unasked' && interactive) {
    return { kind: 'asks' };
  }
  return found.match<McpDecision>({
    missing: () => ({ kind: 'none' }),
    invalid: (path) => ({ kind: 'ignored', path }),
    valid: (path) => ({ kind: 'ignored', path })
  });
}

export function shippedBy(decision: McpDecision): McpServersFile | undefined {
  return decision.kind === 'ships' || decision.kind === 'added' ? decision.file : undefined;
}

/** What the answer put into `apimatic.json`, for the note that confirms it; nothing when it put nothing there. */
export function recordedBy(decision: McpDecision): number | 'off' | undefined {
  if (decision.kind === 'added') {
    return decision.file.count();
  }
  return decision.kind === 'declined' ? 'off' : undefined;
}
