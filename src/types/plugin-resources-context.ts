import { err, ok, Result } from 'neverthrow';
import { FileService } from '../infrastructure/file-service.js';
import { errorMessage } from '../utils/error-utils.js';
import { DirectoryPath } from './file/directoryPath.js';
import { FileName } from './file/fileName.js';
import { FilePath } from './file/filePath.js';
import { McpRead } from './plugin/mcp-read.js';
import { MCP_FILE_NAME, McpServersFile } from './plugin/mcp-servers-file.js';
import { PLUGIN_RESOURCES_DIRECTORY_NAME } from './project-layout.js';

/** `exists` is a file that appeared since the project was read: it is the user's, and is never written over. */
export type McpWriteFailure = 'exists' | 'unwritable';

/** What the user brings into a plugin, under `plugin-resources/` in a project's `src/`. */
export class PluginResourcesContext {
  private readonly fileService = new FileService();

  constructor(private readonly sourceDirectory: DirectoryPath) {}

  private get mcpFile(): FilePath {
    const directory = this.sourceDirectory.join(PLUGIN_RESOURCES_DIRECTORY_NAME, 'mcp');
    return new FilePath(directory, new FileName(MCP_FILE_NAME));
  }

  public async readMcp(): Promise<McpRead> {
    if (!(await this.fileService.fileExists(this.mcpFile))) {
      return McpRead.missing(this.mcpFile);
    }
    let text: string;
    try {
      text = await this.fileService.getContents(this.mcpFile);
    } catch (error) {
      return McpRead.invalid(this.mcpFile, [{ field: null, problem: `could not be read: ${errorMessage(error)}` }]);
    }
    const parsed = McpServersFile.parse(text);
    return parsed.isErr() ? McpRead.invalid(this.mcpFile, parsed.error) : McpRead.valid(this.mcpFile, parsed.value);
  }

  public async writeMcpIfAbsent(file: McpServersFile): Promise<Result<FilePath, McpWriteFailure>> {
    if (await this.fileService.fileExists(this.mcpFile)) {
      return err('exists');
    }
    try {
      await this.fileService.replaceContents(this.mcpFile, file.serialize());
    } catch {
      return err('unwritable');
    }
    return ok(this.mcpFile);
  }
}
