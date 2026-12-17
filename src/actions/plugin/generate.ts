import { err, Result } from 'neverthrow';
import { envInfo } from '../../infrastructure/env-info.js';
import { terminal } from '../../infrastructure/terminal.js';
import { withDirPath } from '../../infrastructure/tmp-extensions.js';
import { PluginService } from '../../infrastructure/services/plugin-service.js';
import { PublishingApiService } from '../../infrastructure/services/publishing-api-service.js';
import { PluginGeneratePrompts } from '../../prompts/plugin/generate.js';
import { CommandMetadata } from '../../types/common/command-metadata.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { PluginConfig } from '../../types/plugin-config-context.js';
import { PluginContext } from '../../types/plugin-context.js';
import { PluginGenerationProblem } from '../../types/plugin/generation-problem.js';
import { McpServersFile } from '../../types/plugin/mcp-servers-file.js';
import { ProjectContext } from '../../types/project-context.js';
import { PublishingProfiles } from '../../types/publish/publishing-profiles.js';
import { TempContext } from '../../types/temp-context.js';
import { ActionResult } from '../action-result.js';
import { PluginRecordMcpAction } from './record-mcp.js';
import { PluginRecordMetadataAction } from './record-metadata.js';

export class PluginGenerateAction {
  private readonly prompts: PluginGeneratePrompts = new PluginGeneratePrompts();
  private readonly pluginService: PluginService = new PluginService();
  private readonly publishingApiService: PublishingApiService = new PublishingApiService();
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
    pluginDirectory: DirectoryPath,
    force: boolean
  ): Promise<ActionResult> => {
    const sourceDirectory = project.sourceDirectory();
    if (project.isSourceDirectory(pluginDirectory)) {
      this.prompts.directoryCannotBeSame(pluginDirectory);
      return ActionResult.failed();
    }

    if (!(await project.sourceExists())) {
      this.prompts.sourceDirectoryDoesNotExist(sourceDirectory);
      return ActionResult.failed();
    }

    const pluginContext = new PluginContext(pluginDirectory);
    if (!force && (await pluginContext.exists()) && !(await this.prompts.overwritePlugin(pluginDirectory))) {
      this.prompts.pluginDirectoryNotEmpty();
      return ActionResult.cancelled();
    }

    const configContext = project.pluginConfig();
    const configState = await configContext.getPluginConfigState();
    if (configState.state === 'unreadable') {
      this.prompts.pluginConfigUnreadable(configState.reason, configState.path);
      return ActionResult.failed();
    }

    const recorded = configState.state === 'missing' ? PluginConfig.empty : configState;
    const found = await project.pluginResources().readMcp();
    let switchedOn: McpServersFile | undefined;
    if (recorded.mcp() === 'on') {
      switchedOn = found.match<McpServersFile | undefined>({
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
      if (switchedOn === undefined) {
        return ActionResult.failed();
      }
    }

    if (!recorded.isSetUp() && !terminal.isInteractive()) {
      this.prompts.setupNeedsTerminal(sourceDirectory, recorded);
      return ActionResult.failed();
    }

    const identified = recorded.hasMetadata()
      ? ActionResult.success(recorded)
      : await new PluginRecordMetadataAction(this.configDir, this.commandMetadata, this.authKey).execute(project);
    if (!identified.isSuccess()) {
      return identified.discardValue();
    }

    const config = identified.getValue();
    const selfHosted = envInfo.engineUrl().isSelfHosted();
    const asksMcp = config.mcp() === 'unasked' && terminal.isInteractive() && !selfHosted;
    const metadata = config.metadata();
    const answered = asksMcp
      ? await new PluginRecordMcpAction().execute(project, found)
      : ActionResult.success(switchedOn);
    if (!answered.isSuccess()) {
      if (metadata !== undefined && !recorded.hasMetadata()) {
        this.prompts.configurationRecorded(metadata, undefined);
      }
      return answered.discardValue();
    }

    const mcp = answered.getValue();
    if (mcp === undefined && !asksMcp && !selfHosted) {
      found.match({
        missing: () => undefined,
        invalid: (path) => this.prompts.mcpIgnored(path),
        valid: (path) => this.prompts.mcpIgnored(path)
      });
    }
    if (mcp !== undefined && !asksMcp) {
      this.prompts.mcpServersIncluded(mcp.count());
    }
    this.prompts.literalSecrets(mcp?.literalSecrets() ?? []);

    if (metadata !== undefined && (asksMcp || !recorded.hasMetadata())) {
      this.prompts.configurationRecorded(metadata, mcp?.count());
    }

    const selection = config.hasRecordedLanguages() ? config.recordedLanguages() : await this.prompts.selectLanguages();
    if (!selection?.length) {
      this.prompts.noLanguagesSelected();
      return ActionResult.cancelled();
    }
    this.prompts.recordedLanguagesIncluded(config.recordedLanguages());

    this.prompts.languagesNotIncluded(config.unsupportedLanguages());

    // Asked before the config is written, so a declined run leaves no language claimed in it.
    const couldPublishInstead =
      !envInfo.engineUrl().isSelfHosted() &&
      selection.some((language) => !config.publishedLanguages().includes(language)) &&
      (
        await this.prompts.checkPublishingProfiles(
          this.publishingApiService.getPublishingProfiles(this.configDir, this.commandMetadata.shell, this.authKey)
        )
      )
        .andThen(PublishingProfiles.create)
        .map((profiles) => profiles.getActiveProfiles().length > 0)
        .unwrapOr(false);
    if (couldPublishInstead && !(await this.prompts.confirmLocalPlugin(recorded.isSetUp()))) {
      this.prompts.localPluginCancelled();
      return ActionResult.cancelled();
    }

    const generated = await withDirPath(async (tempDirectory) => {
      const written = await configContext.recordLanguages(selection);
      if (written.isErr()) {
        return err<void, PluginGenerationProblem>({ kind: 'configNotPrepared', failure: written.error });
      }

      const upload = await project.pluginBuildZip(tempDirectory, selection, mcp !== undefined);
      if (upload.isErr()) {
        return err<void, PluginGenerationProblem>(upload.error);
      }

      const stream = await this.prompts.generatePlugin(
        this.pluginService.generatePlugin(upload.value, this.configDir, this.commandMetadata, this.authKey)
      );
      if (stream.isErr()) {
        return err<void, PluginGenerationProblem>({ kind: 'generationFailed', error: stream.error });
      }

      const archive = await new TempContext(tempDirectory).save(stream.value);
      const saved: Result<void, PluginGenerationProblem> = await pluginContext.save(archive);
      return saved;
    });
    if (generated.isErr()) {
      this.prompts.pluginNotGenerated(generated.error, sourceDirectory);
      return ActionResult.failed();
    }

    if (mcp !== undefined && !(await pluginContext.hasMcpConfig())) {
      if (selfHosted) {
        this.prompts.mcpNotInSelfHostedPlugin();
      } else {
        this.prompts.mcpNotInPlugin();
      }
    }
    this.prompts.installPluginLocally(pluginDirectory);
    if (couldPublishInstead) {
      this.prompts.previewOnly();
    }

    return ActionResult.success();
  };
}
