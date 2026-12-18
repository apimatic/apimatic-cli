import { envInfo } from '../../infrastructure/env-info.js';
import { PortalProjectPaths, PortalProjectService } from '../../infrastructure/portal-project-service.js';
import { PortalArtifactsService } from '../../infrastructure/services/portal-artifacts-service.js';
import { PortalAuthorizationService } from '../../infrastructure/services/portal-authorization-service.js';
import { withDirPath } from '../../infrastructure/tmp-extensions.js';
import { PreparePortalProjectPrompts } from '../../prompts/portal/prepare-project.js';
import { CommandMetadata } from '../../types/common/command-metadata.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { McpServersFile } from '../../types/plugin/mcp-servers-file.js';
import { PortalArtifacts } from '../../types/portal/portal-artifacts.js';
import { PortalBuildOptions, PortalSource } from '../../types/portal/portal-source.js';
import { ProjectContext } from '../../types/project-context.js';
import { ActionResult } from '../action-result.js';

/** What the caller does within the shared run, in the order the run does it. */
export interface PreparationSteps {
  /** Asked once the source is read, before the artifacts are fetched; false cancels the run. */
  confirm?: () => Promise<boolean>;
  onPrepared: (
    portalProject: PortalProjectPaths,
    source: PortalSource,
    artifacts: PortalArtifacts
  ) => Promise<ActionResult>;
}

export class PreparePortalProjectAction {
  private readonly prompts: PreparePortalProjectPrompts = new PreparePortalProjectPrompts();
  private readonly projectService = new PortalProjectService();
  private readonly authorizationService = new PortalAuthorizationService();
  private readonly artifactsService = new PortalArtifactsService();

  public constructor(
    private readonly configDir: DirectoryPath,
    private readonly commandMetadata: CommandMetadata,
    private readonly authKey: string | null = null
  ) {}

  /** Takes the caller's next step rather than returning, because its temporary directories must outlive this call. */
  public readonly execute = async (
    project: ProjectContext,
    build: PortalBuildOptions,
    { confirm = async () => true, onPrepared }: PreparationSteps
  ): Promise<ActionResult> => {
    const sourceDirectory = project.sourceDirectory();

    const runtimeProblem = this.projectService.runtimeProblem();
    if (runtimeProblem !== null) {
      this.prompts.runtimeUnsupported(runtimeProblem);
      return ActionResult.failed();
    }

    // Vite drops a slash from a share's `\\server`, so the portal would be built without its static files.
    if (sourceDirectory.isOnNetworkShare()) {
      this.prompts.networkShareUnsupported(sourceDirectory);
      return ActionResult.failed();
    }

    const authorization = await this.authorizationService.authorize(
      this.configDir,
      this.commandMetadata.shell,
      this.authKey
    );
    if (authorization.isErr()) {
      this.prompts.authorizationFailed(authorization.error);
      return ActionResult.failed();
    }

    // Ahead of the server run, which can take minutes: a mistake or a question should not wait on it.
    const source = await project.portalSource().resolve(build);
    if (source.isErr()) {
      this.prompts.sourceProblem(source.error, sourceDirectory);
      return ActionResult.failed();
    }
    this.prompts.filesShadowedByStatic(source.value.shadowedFiles);
    this.prompts.contentNotices(source.value.contentNotices, sourceDirectory);
    this.prompts.htmlNotices(source.value.frame.notices, sourceDirectory);
    this.prompts.unmergedSpecs(source.value.unmergedSpecs, sourceDirectory);
    this.prompts.leftOutSpecs(source.value.leftOutSpecs, sourceDirectory);
    if (source.value.config.usesGoogleAnalytics()) {
      this.prompts.googleAnalyticsCountsPageChanges();
    }
    const needsArtifacts = source.value.generatedPages.needsArtifacts();
    if (!needsArtifacts) {
      this.prompts.buildingWithoutSdks();
    }

    // The service refuses a bundled plugin's MCP switch without a file it can use, after the upload.
    // A self-hosted engine reads no resources, so nothing is checked or uploaded for it.
    const pluginConfig = await project.pluginConfig().getPluginConfigState();
    const shipsMcp =
      needsArtifacts &&
      source.value.generatedPages.bundlesPlugin() &&
      !envInfo.engineUrl().isSelfHosted() &&
      pluginConfig.state === 'present' &&
      pluginConfig.mcp() === 'on';
    if (shipsMcp) {
      const servers = (await project.pluginResources().readMcp()).match<McpServersFile | undefined>({
        missing: (path) => {
          this.prompts.mcpFileMissing(path);
          return undefined;
        },
        invalid: (path, findings) => {
          this.prompts.mcpFileInvalid(path, findings);
          return undefined;
        },
        valid: (_path, file) => file
      });
      if (servers === undefined) {
        return ActionResult.failed();
      }
      this.prompts.mcpServersFound(servers.count());
      this.prompts.literalSecrets(servers.literalSecrets());
    }

    if (!(await confirm())) {
      return ActionResult.cancelled();
    }

    // The artifacts live in this directory for as long as the caller needs them, so it wraps
    // everything that reads them rather than being opened and closed around the call.
    return await withDirPath(async (artifactsDirectory) => {
      let artifacts = PortalArtifacts.none();
      if (needsArtifacts) {
        const build = await project.portalBuildZip(artifactsDirectory, shipsMcp);
        if (build.isErr()) {
          this.prompts.sourceNotZipped(build.error, sourceDirectory);
          return ActionResult.failed();
        }

        const generated = await this.prompts.generateArtifacts(
          this.artifactsService.generate(
            build.value,
            artifactsDirectory,
            this.configDir,
            this.commandMetadata,
            this.authKey
          )
        );
        if (generated.isErr()) {
          return ActionResult.failed();
        }
        artifacts = generated.value;
      }

      const codeSamples = artifacts.codeSampleCatalogs.placedOn(source.value.specs, source.value.specDirectory);
      this.prompts.sharedEndpoints(codeSamples.sharedEndpoints(), sourceDirectory);
      this.prompts.unplacedSamples(codeSamples.unplaced(), sourceDirectory);

      const missing = source.value.generatedPages.missingFrom(artifacts);
      if (missing !== null) {
        this.prompts.artifactsIncomplete(missing);
        return ActionResult.failed();
      }

      return await withDirPath(async (tempDirectory) => {
        const portalProject = await this.projectService.prepare(tempDirectory, source.value, artifacts);
        if (portalProject.isErr()) {
          this.prompts.runtimeUnsupported(portalProject.error);
          return ActionResult.failed();
        }

        return await onPrepared(portalProject.value, source.value, artifacts);
      });
    });
  };
}
