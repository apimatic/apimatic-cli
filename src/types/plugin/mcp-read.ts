import { FilePath } from '../file/filePath.js';
import { McpFinding, McpServersFile } from './mcp-servers-file.js';

/** What each outcome of a read is rendered as, for `match`. Each is handed where the file is, or would be. */
export type McpReadHandlers<T> = {
  missing(path: FilePath): T;
  invalid(path: FilePath, findings: readonly McpFinding[]): T;
  valid(path: FilePath, file: McpServersFile): T;
};

/** What a project's `mcp.json` came to when it was read. */
export class McpRead {
  private constructor(
    private readonly path: FilePath,
    private readonly findings: readonly McpFinding[] | undefined,
    private readonly file: McpServersFile | undefined
  ) {}

  public static missing(path: FilePath): McpRead {
    return new McpRead(path, undefined, undefined);
  }

  public static invalid(path: FilePath, findings: readonly McpFinding[]): McpRead {
    return new McpRead(path, findings, undefined);
  }

  public static valid(path: FilePath, file: McpServersFile): McpRead {
    return new McpRead(path, undefined, file);
  }

  public match<T>(handlers: McpReadHandlers<T>): T {
    if (this.file !== undefined) {
      return handlers.valid(this.path, this.file);
    }
    return this.findings === undefined ? handlers.missing(this.path) : handlers.invalid(this.path, this.findings);
  }
}
