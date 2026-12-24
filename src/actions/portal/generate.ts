import { PortalBuildService } from '../../infrastructure/portal-build-service.js';
import { PortalProjectPaths } from '../../infrastructure/portal-project-service.js';
import { PortalGeneratePrompts } from '../../prompts/portal/generate.js';
import { CommandMetadata } from '../../types/common/command-metadata.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { PortalContext } from '../../types/portal-context.js';
import { SiteAddress } from '../../types/portal/config/site-address.js';
import { PortalBuildOptions } from '../../types/portal/portal-source.js';
import { ProjectContext } from '../../types/project-context.js';
import { ActionResult } from '../action-result.js';
import { PreparePortalProjectAction } from './prepare-project.js';

export class GenerateAction {
  private readonly prompts: PortalGeneratePrompts = new PortalGeneratePrompts();
  private readonly buildService = new PortalBuildService();
  private readonly configDir: DirectoryPath;
  private readonly commandMetadata: CommandMetadata;
  private readonly authKey: string | null;

  constructor(configDir: DirectoryPath, commandMetadata: CommandMetadata, authKey: string | null = null) {
    this.configDir = configDir;
    this.commandMetadata = commandMetadata;
    this.authKey = authKey;
  }

  public readonly execute = async (
    project: ProjectContext,
    portalDirectory: DirectoryPath,
    force: boolean,
    zipPortal: boolean,
    build: PortalBuildOptions
  ): Promise<ActionResult> => {
    if (project.isSourceDirectory(portalDirectory)) {
      this.prompts.directoryCannotBeSame(portalDirectory);
      return ActionResult.failed();
    }

    // The destination is emptied before the site is written, so a destination that holds
    // the source would delete the very files being built from.
    if (project.isSourceWithin(portalDirectory)) {
      this.prompts.destinationContainsSource(project.sourceDirectory(), portalDirectory);
      return ActionResult.failed();
    }

    const portalContext = new PortalContext(portalDirectory);
    const prepare = new PreparePortalProjectAction(this.configDir, this.commandMetadata, this.authKey);
    return await prepare.execute(project, build, {
      confirm: () => this.confirmOverwrite(portalContext, portalDirectory, force),
      onPrepared: (portalProject, source) =>
        this.build(portalProject, source.config.siteAddress(), portalContext, portalDirectory, zipPortal)
    });
  };

  private async confirmOverwrite(
    portalContext: PortalContext,
    portalDirectory: DirectoryPath,
    force: boolean
  ): Promise<boolean> {
    if (force || !(await portalContext.exists()) || (await this.prompts.overwritePortal(portalDirectory))) {
      return true;
    }
    this.prompts.portalDirectoryNotEmpty();
    return false;
  }

  private async build(
    portalProject: PortalProjectPaths,
    site: SiteAddress | null,
    portalContext: PortalContext,
    portalDirectory: DirectoryPath,
    zipPortal: boolean
  ): Promise<ActionResult> {
    const build = await this.prompts.buildPortal(this.buildService.build(portalProject));

    if (build.isErr()) {
      // Written before the temp directory is removed, so the log outlives the build.
      const logPath = await portalContext.saveBuildLog(build.error.log);
      this.prompts.buildFailed(build.error.log, logPath);
      return ActionResult.failed();
    }
    if (build.value.unrenderedPages.length > 0) {
      this.prompts.pagesNotRendered(build.value.unrenderedPages, build.value.renderErrors);
    }

    const saved = await this.prompts.savePortal(portalContext.save(build.value.output, zipPortal));
    if (saved.isErr()) {
      return ActionResult.failed();
    }

    this.prompts.portalGenerated(portalDirectory);
    this.prompts.nextSteps(portalDirectory, zipPortal, site);

    return ActionResult.success();
  }
}
