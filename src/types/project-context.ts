import { err, ok, Result } from 'neverthrow';
import { FileService } from '../infrastructure/file-service.js';
import { errorMessage } from '../utils/error-utils.js';
import { removeQuotes } from '../utils/string-utils.js';
import { ApimaticConfigContext } from './apimatic-config-context.js';
import { DirectoryPath } from './file/directoryPath.js';
import { FileName } from './file/fileName.js';
import { FilePath } from './file/filePath.js';
import { FileProblem } from './file/file-problem.js';
import { PluginConfigContext } from './plugin-config-context.js';
import { PluginBuildProblem } from './plugin/generation-problem.js';
import { PluginResourcesContext } from './plugin-resources-context.js';
import { PortalSourceContext } from './portal-source-context.js';
import {
  LOCAL_ONLY_DIRECTORY_NAMES,
  OUTPUT_DIRECTORY_NAMES,
  PLUGIN_ONLY_DIRECTORY_NAMES,
  SOURCE_DIRECTORY_NAME,
  SPEC_DIRECTORY_NAME,
  STUBS_DIRECTORY_NAME
} from './project-layout.js';
import { Language } from './sdk/generate.js';
import { SpecContext } from './spec-context.js';
import { TempContext } from './temp-context.js';

export const GITIGNORE = '.gitignore';

// `plugin publish` runs `git init` in /plugin/, so a repository tracking it would nest one inside another.
export const GENERATED: readonly string[] = Object.values(OUTPUT_DIRECTORY_NAMES).map((name) => `/${name}/`);

/** Neither stops a portal being built, so the wizard says so and carries on. */
export type GitignoreFailure = 'unreadable' | 'unwritable';

export type SpecZipProblem =
  | { kind: 'noSpec'; specDirectory: DirectoryPath }
  | { kind: 'unreadable'; specDirectory: DirectoryPath; reason: string }
  | { kind: 'symlinks'; specDirectory: DirectoryPath; symlinks: FilePath[] }
  | { kind: 'zipFailed'; specDirectory: DirectoryPath; reason: string };

export class ProjectContext {
  private readonly fileService = new FileService();

  private constructor(private readonly projectDirectory: DirectoryPath, private readonly source: DirectoryPath) {}

  public static at(input: string | undefined): ProjectContext {
    return ProjectContext.in(DirectoryPath.createInput(input));
  }

  public static in(projectDirectory: DirectoryPath): ProjectContext {
    return new ProjectContext(projectDirectory, projectDirectory.join(SOURCE_DIRECTORY_NAME));
  }

  private get gitignore(): FilePath {
    return new FilePath(this.projectDirectory, new FileName(GITIGNORE));
  }

  public sourceDirectory(): DirectoryPath {
    return this.source;
  }

  public specDirectory(): DirectoryPath {
    return this.source.join(SPEC_DIRECTORY_NAME);
  }

  public isSourceDirectory(directory: DirectoryPath): boolean {
    return this.source.isEqual(directory);
  }

  public isSourceWithin(directory: DirectoryPath): boolean {
    return directory.contains(this.source);
  }

  /** The SDK directory itself: the `--destination` when one is named, else `sdk/<language>` beside the source. */
  public sdkDirectory(language: Language, destination?: DirectoryPath): DirectoryPath {
    return destination ?? this.projectDirectory.join(OUTPUT_DIRECTORY_NAMES.sdk, language);
  }

  public portalDirectory(destination?: string): DirectoryPath {
    return this.outputDirectory(OUTPUT_DIRECTORY_NAMES.portal, destination);
  }

  public pluginDirectory(destination?: string): DirectoryPath {
    return this.outputDirectory(OUTPUT_DIRECTORY_NAMES.plugin, destination);
  }

  /** A value that names nothing is no value: `mock generate` empties this directory, so it never reads as the working directory. */
  public stubsDirectory(written?: string): DirectoryPath {
    const named = removeQuotes(written?.trim() ?? '');
    return named ? new DirectoryPath(named) : this.projectDirectory.join(STUBS_DIRECTORY_NAME);
  }

  public async sourceExists(): Promise<boolean> {
    return await this.fileService.directoryExists(this.source);
  }

  /** For a prompt validator, which cannot await. */
  public sourceExistsSync(): boolean {
    return this.fileService.directoryExistsSync(this.source);
  }

  public async specsExist(): Promise<boolean> {
    return await new SpecContext(this.specDirectory()).validate();
  }

  public async specZip(tempDirectory: DirectoryPath): Promise<Result<FilePath, SpecZipProblem>> {
    const specDirectory = this.specDirectory();
    if (!(await this.specsExist())) {
      return err({ kind: 'noSpec', specDirectory });
    }
    const symlinks = await this.fileService.findSymlinks(specDirectory);
    if (symlinks.isErr()) {
      return err({ kind: 'unreadable', specDirectory, reason: symlinks.error });
    }
    if (symlinks.value.length > 0) {
      return err({ kind: 'symlinks', specDirectory, symlinks: symlinks.value });
    }
    const zipped = await new TempContext(tempDirectory).zip(specDirectory);
    return zipped.mapErr(({ reason }): SpecZipProblem => ({ kind: 'zipFailed', specDirectory, reason }));
  }

  public async buildZip(
    tempDirectory: DirectoryPath,
    packageSettingsDirectory?: DirectoryPath
  ): Promise<Result<FilePath, FileProblem>> {
    const leftOut = [...LOCAL_ONLY_DIRECTORY_NAMES, ...PLUGIN_ONLY_DIRECTORY_NAMES];
    const staged = await this.stagedBuild(tempDirectory, leftOut, packageSettingsDirectory);
    if (staged.isErr()) {
      return err(staged.error);
    }
    return await new TempContext(tempDirectory).zip(staged.value);
  }

  /** The service builds a portal's plugin from this upload, so it carries the resources that plugin ships. */
  public async portalBuildZip(tempDirectory: DirectoryPath): Promise<Result<FilePath, FileProblem>> {
    const config = await this.pluginConfig().getPluginConfigState();
    const shipsResources = config.state === 'present' && config.mcp() === 'on';
    const leftOut = shipsResources
      ? LOCAL_ONLY_DIRECTORY_NAMES
      : [...LOCAL_ONLY_DIRECTORY_NAMES, ...PLUGIN_ONLY_DIRECTORY_NAMES];
    const staged = await this.stagedBuild(tempDirectory, leftOut);
    if (staged.isErr()) {
      return err(staged.error);
    }
    return await new TempContext(tempDirectory).zip(staged.value);
  }

  /** The user's resources are uploaded only when the plugin ships them, so a file it ignores stays here. */
  public async pluginBuildZip(
    tempDirectory: DirectoryPath,
    languages: readonly Language[],
    withResources: boolean
  ): Promise<Result<FilePath, PluginBuildProblem>> {
    const leftOut = withResources
      ? LOCAL_ONLY_DIRECTORY_NAMES
      : [...LOCAL_ONLY_DIRECTORY_NAMES, ...PLUGIN_ONLY_DIRECTORY_NAMES];
    const staged = await this.stagedBuild(tempDirectory, leftOut);
    if (staged.isErr()) {
      return err(staged.error);
    }
    const covered = await new PluginConfigContext(staged.value).coverOnly(languages);
    if (covered.isErr()) {
      return err({ kind: 'configNotPrepared', failure: covered.error });
    }
    return await new TempContext(tempDirectory).zip(staged.value);
  }

  public portalSource(): PortalSourceContext {
    return new PortalSourceContext(this.source);
  }

  public pluginResources(): PluginResourcesContext {
    return new PluginResourcesContext(this.source);
  }

  public pluginConfig(): PluginConfigContext {
    return new PluginConfigContext(this.source);
  }

  public config(): ApimaticConfigContext {
    return new ApimaticConfigContext(this.source);
  }

  /**
   * Appends what is missing and rewrites nothing. A project may already have a `.gitignore` the
   * user wrote, and a run that adds no entry leaves the file untouched.
   */
  public async upsertGitignore(): Promise<Result<void, GitignoreFailure>> {
    let existing: string;
    try {
      existing = (await this.fileService.fileExists(this.gitignore))
        ? await this.fileService.getContents(this.gitignore)
        : '';
    } catch {
      return err('unreadable');
    }

    const listed = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
    const missing = GENERATED.filter((entry) => !listed.has(entry));
    if (missing.length === 0) {
      return ok(undefined);
    }

    const separator = existing === '' || existing.endsWith('\n') ? '' : '\n';
    try {
      await this.fileService.writeContents(this.gitignore, `${existing}${separator}${missing.join('\n')}\n`);
    } catch {
      return err('unwritable');
    }
    return ok(undefined);
  }

  // A copy that fails is reported as a zip that fails: either way, the build could not be packed.
  private async stagedBuild(
    tempDirectory: DirectoryPath,
    leftOut: readonly string[],
    packageSettingsDirectory?: DirectoryPath
  ): Promise<Result<DirectoryPath, FileProblem>> {
    const staged = tempDirectory.join(SOURCE_DIRECTORY_NAME);
    const excluded = leftOut.map((name) => new FileName(name));
    try {
      await this.fileService.copyDirectoryContentsFollowingLinks(this.source, staged, excluded);
      if (packageSettingsDirectory) {
        const packageSettings = staged.join('package-settings');
        await this.fileService.copyDirectoryContentsFollowingLinks(packageSettingsDirectory, packageSettings);
      }
      return ok(staged);
    } catch (error) {
      return err({ kind: 'zipFailed', reason: errorMessage(error) });
    }
  }

  private outputDirectory(name: string, destination: string | undefined): DirectoryPath {
    return destination ? new DirectoryPath(destination) : this.projectDirectory.join(name);
  }
}
