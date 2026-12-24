import { PublishingApiService } from '../../infrastructure/services/publishing-api-service.js';
import { withDirPath } from '../../infrastructure/tmp-extensions.js';
import { LauncherService } from '../../infrastructure/launcher-service.js';
import { SdkPublishPrompts } from '../../prompts/sdk/publish.js';
import { CommandMetadata } from '../../types/common/command-metadata.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { PublishType } from '../../types/publish-api/publishing-profile-item.js';
import { PublishingInfo } from '../../types/publish-api/publishing-info.js';
import { ProfileId } from '../../types/publish/profile-id.js';
import { SemVersion } from '../../types/publish/version.js';
import { Language, Stability } from '../../types/sdk/generate.js';
import { TestsChoice } from '../../types/sdk/tests-choice.js';
import { PublishingProfile } from '../../types/publish/publishing-profile.js';
import { PackageSettingsContext } from '../../types/package-settings-context.js';
import { ProjectContext } from '../../types/project-context.js';
import { ActionResult } from '../action-result.js';
import { GenerateAction } from './generate.js';
import { RecordPublishedSdkAction } from './record-published-sdk.js';
import { FileName } from '../../types/file/fileName.js';
import { FilePath } from '../../types/file/filePath.js';
import { GitContext } from '../../types/git-context.js';
import { GitVersion } from '../../types/git/git-version.js';
import { GitService } from '../../infrastructure/git-service.js';

export class SdkPublishAction {
  private readonly prompts: SdkPublishPrompts = new SdkPublishPrompts();
  private readonly publishingApiService: PublishingApiService = new PublishingApiService();
  private readonly launcherService: LauncherService = new LauncherService();
  private readonly gitService: GitService = new GitService();

  public constructor(private readonly configDir: DirectoryPath, private readonly commandMetadata: CommandMetadata) {}

  public readonly execute = async (
    project: ProjectContext,
    sdkDirectory: DirectoryPath,
    language: Language,
    stability: Stability,
    tests: TestsChoice,
    publishType: PublishType[],
    force: boolean,
    canAsk: boolean,
    gitInit: boolean,
    profileId: ProfileId,
    semVersion: SemVersion,
    publishingProfile: PublishingProfile,
    dryRun: boolean,
    publishingSummary: string,
    onPublishSdkError: (errorMessage: string) => void
  ): Promise<ActionResult> => {
    if (!publishType.includes(PublishType.PackagePublishing)) {
      this.prompts.sourceCodeOnlyPublishingNotice();
    }

    const publishResult = await withDirPath(async (tempDirectory): Promise<ActionResult<PublishingInfo>> => {
      const packageConfigurationData = publishingProfile.getPackageConfigurationDataForLanguage(language);
      let packageSettingsDirectory: DirectoryPath | undefined;

      if (packageConfigurationData) {
        packageSettingsDirectory = tempDirectory.join('package-settings');
        const packageSettingsContext = new PackageSettingsContext(packageSettingsDirectory);
        await packageSettingsContext.writeConfiguration(packageConfigurationData, language);
      }

      const sdkGenerateAction = new GenerateAction(this.configDir, this.commandMetadata);
      const sdkGenerationResult = await sdkGenerateAction.execute(
        project,
        sdkDirectory,
        language,
        stability,
        tests,
        force,
        canAsk,
        gitInit,
        packageSettingsDirectory
      );
      if (sdkGenerationResult.isActionRequired()) {
        this.prompts.conflictsNotPublished();
      }
      if (!sdkGenerationResult.isSuccess()) {
        return sdkGenerationResult.discardValue();
      }

      if (dryRun) {
        this.prompts.dryRunNotice(sdkDirectory, publishingSummary);
        const readmeFilePath = new FilePath(sdkDirectory, new FileName('README.md'));
        await this.launcherService.openDirectoryInEditorOrFileExplorer(sdkDirectory, readmeFilePath);
        return ActionResult.success();
      }

      const gitContext = new GitContext(sdkDirectory);
      const git = (await gitContext.hasGitDirectory()) ? await this.gitService.version() : GitVersion.none();
      const sdkFile = await gitContext.archiveForUpload(git, tempDirectory);
      if (sdkFile.isErr()) {
        this.prompts.sdkNotZipped(sdkDirectory, sdkFile.error);
        return ActionResult.failed();
      }

      const publishSdkResponse = await this.prompts.publishSdk(
        this.publishingApiService.publishSdkPackage(
          sdkFile.value,
          profileId,
          language,
          semVersion,
          publishType,
          this.configDir,
          this.commandMetadata.shell
        )
      );

      if (publishSdkResponse.isErr()) {
        this.prompts.sdkPublishingServiceError(publishSdkResponse.error);
        onPublishSdkError(publishSdkResponse.error.errorMessage);
        return ActionResult.failed();
      }

      return ActionResult.success(publishSdkResponse.value);
    });

    if (!publishResult.isSuccess()) {
      return publishResult.discardValue();
    }

    // A dry run publishes nothing, so recording it would claim an SDK that does not exist anywhere.
    if (dryRun) {
      this.prompts.dryRunPluginConfigNotice();
      return ActionResult.success();
    }

    const publishingInfo = publishResult.getValue();
    this.prompts.publishingRunningNotice(publishingSummary);
    this.prompts.publishingLogsMessage(publishingInfo.publishingLogUrl);

    const publishingOutcome = await this.prompts.pollPublishingStatus(() =>
      this.publishingApiService.getSdkPublishingLog(
        publishingInfo.publishLogId,
        this.configDir,
        this.commandMetadata.shell
      )
    );

    if (publishingOutcome.approvalUrl) {
      this.prompts.approvalNeeded(publishingOutcome.approvalUrl);
    }

    switch (publishingOutcome.status) {
      case 'succeeded':
        await new RecordPublishedSdkAction().execute(project, language, publishingProfile, publishType, semVersion);
        return ActionResult.success();
      case 'cancelled':
        return ActionResult.cancelled();
      case 'failed':
        return ActionResult.failed();
      default:
        throw publishingOutcome.status satisfies never;
    }
  };
}
