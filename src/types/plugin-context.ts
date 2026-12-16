import { Result } from 'neverthrow';
import { FileService } from '../infrastructure/file-service.js';
import { ZipService } from '../infrastructure/zip-service.js';
import { DirectoryPath } from './file/directoryPath.js';
import { FileName } from './file/fileName.js';
import { FilePath } from './file/filePath.js';
import { FileProblem } from './file/file-problem.js';
import { PluginContents } from './plugin/plugin-contents.js';

const GIT_DIRECTORY_NAME = '.git';

const MCP_CONFIG_FILE_NAME = '.mcp.json';

export class PluginContext {
  private readonly fileService = new FileService();
  private readonly zipService = new ZipService();

  constructor(private readonly pluginDirectory: DirectoryPath) {}

  public async exists(): Promise<boolean> {
    return !(await this.fileService.directoryEmpty(this.pluginDirectory));
  }

  public async describeContents(): Promise<PluginContents> {
    const directory = await this.fileService.getDirectory(this.pluginDirectory);
    const publishable = directory.excluding([new FileName(GIT_DIRECTORY_NAME)]);

    return { fileCount: publishable.countFiles(), directoryCount: publishable.countDirectories() };
  }

  public async isGitInitialized(): Promise<boolean> {
    return await this.fileService.directoryExists(this.pluginDirectory.join(GIT_DIRECTORY_NAME));
  }

  /** Whether the service wrote the user's MCP servers into the plugin, which one older than them does not. */
  public async hasMcpConfig(): Promise<boolean> {
    return await this.fileService.fileExists(new FilePath(this.pluginDirectory, new FileName(MCP_CONFIG_FILE_NAME)));
  }

  public async save(tempPluginFilePath: FilePath): Promise<Result<void, FileProblem>> {
    // This directory is the user's repository once published: emptying it outright would discard their history.
    await this.fileService.cleanDirectoryExcluding(this.pluginDirectory, [new FileName(GIT_DIRECTORY_NAME)]);
    const unpacked = await this.zipService.unArchive(tempPluginFilePath, this.pluginDirectory);
    return unpacked.mapErr((reason): FileProblem => ({ kind: 'unzipFailed', reason }));
  }
}
