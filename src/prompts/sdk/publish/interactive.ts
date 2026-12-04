import { confirm, isCancel, log, select, text } from '@clack/prompts';
import { Result } from 'neverthrow';
import { format as f } from '../../../prompts/format.js';
import { withSpinner } from '../../prompt.js';
import { DirectoryPath } from '../../../types/file/directoryPath.js';
import { ServiceError } from '../../../infrastructure/service-error.js';
import {
  PublishingProfileWithLanguagesGroup,
  PublishingProfileItem,
  PublishType
} from '../../../types/publish-api/publishing-profile-item.js';
import { PublishingProfile } from '../../../types/publish/publishing-profile.js';
import { AVAILABLE_LANGUAGES, Language, languageLabel, Stability } from '../../../types/sdk/generate.js';
import { SemVersion } from '../../../types/publish/version.js';
import { SDK_PUBLISHING_OVERVIEW_URL } from '../../publishing/links.js';

export class SdkPublishInteractivePrompts {
  /** What the directory question answers with while a destination holding the source is typed. */
  public destinationContainsSource(sourceDirectory: DirectoryPath, sdkDirectory: DirectoryPath): string {
    return (
      `The destination ${f.path(sdkDirectory)} contains your source directory ` +
      `${f.path(sourceDirectory)}, and everything in the destination is replaced by the ` +
      `generated SDK. Choose a destination outside it, such as ${f.flag('destination', './sdk')}.`
    );
  }

  public async inputWorkingDirectory(
    defaultDirectory: DirectoryPath,
    validator: (value: string | undefined) => string | Error | undefined
  ): Promise<DirectoryPath | undefined> {
    const value = await text({
      message: `Enter the path to the directory containing the ${f.var('src')} folder:`,
      placeholder: defaultDirectory.toString(),
      defaultValue: defaultDirectory.toString(),
      validate: validator
    });

    if (isCancel(value)) {
      return undefined;
    }

    return DirectoryPath.fromUserInput(value);
  }

  public async noInputDirectoryProvided() {
    log.error('No input directory was provided.');
  }

  public async inputSdkDirectory(
    defaultDirectory: DirectoryPath,
    validator: (value: string | undefined) => string | Error | undefined
  ): Promise<DirectoryPath | undefined> {
    const value = await text({
      message: 'Enter the destination path for the generated SDK:',
      placeholder: defaultDirectory.toString(),
      defaultValue: defaultDirectory.toString(),
      validate: validator
    });

    if (isCancel(value)) {
      return undefined;
    }

    return DirectoryPath.fromUserInput(value);
  }

  public async noSdkDirectoryProvided() {
    log.error('No SDK directory was provided.');
  }

  public async getPublishingProfiles(fn: Promise<Result<PublishingProfileItem[], ServiceError>>) {
    return withSpinner(
      'Searching for publishing profiles',
      'Profile search complete.',
      'Failed to fetch publishing profiles.',
      fn
    );
  }

  public getPublishingProfilesServiceError(serviceError: ServiceError) {
    log.error(serviceError.errorMessage);
  }

  public noPublishingProfilesFound() {
    log.error(
      `No publishing profiles found. Please create a publishing profile on the APIMatic App before publishing an SDK.\n\nLearn more: ${f.link(
        SDK_PUBLISHING_OVERVIEW_URL
      )}`
    );
  }

  public noProfileWithEnabledLanguagesFound() {
    log.error(
      `No publishing profiles found with languages enabled for Source Code Publishing or Package Publishing. Please enable at least one language in a publishing profile before publishing an SDK.\n\nLearn more: ${f.link(
        SDK_PUBLISHING_OVERVIEW_URL
      )}`
    );
  }

  public async selectPublishingProfile(
    groups: PublishingProfileWithLanguagesGroup[]
  ): Promise<PublishingProfileItem | undefined> {
    const publishingProfile = await select({
      message: 'Select a publishing profile:',
      options: groups.flatMap((group) =>
        group.profiles.map(({ profile, enabledLanguages }) => ({
          value: profile,
          hint: group.apiGroupName,
          label: `${profile.name} | ${enabledLanguages.join(', ')} | ID: ${profile.id}`
        }))
      )
    });

    if (isCancel(publishingProfile)) {
      return undefined;
    }

    return publishingProfile;
  }

  public noPublishingProfileSelected() {
    log.error('No publishing profile was selected.');
  }

  public async selectLanguage(
    publishingProfile: PublishingProfile,
    offered: readonly Language[]
  ): Promise<Language | undefined> {
    const options = offered.map((language) => ({
      value: language,
      label: `${language} (${publishingProfile
        .getPublishTypesForLanguage(language)
        .map((t) => (t === PublishType.PackagePublishing ? 'Package' : 'Source Code'))
        .join(' + ')})`
    }));

    const language = await select({
      message: 'Select a language to publish:',
      options
    });

    if (isCancel(language)) {
      return undefined;
    }

    return language as Language;
  }

  public noLanguageSelected() {
    log.error('No language was selected for publishing.');
  }

  /**
   * The profile is configured for languages the CLI cannot generate yet. Named rather than
   * reported as an empty list, so the reason reads as timing rather than a broken profile.
   */
  public noAvailableLanguageOnProfile(enabled: readonly Language[]) {
    log.error(
      `This publishing profile is configured for ${enabled.map(languageLabel).join(', ')}, ` +
        `and none of those can be generated yet.\n` +
        `Available now: ${AVAILABLE_LANGUAGES.map(languageLabel).join(', ')}`
    );
  }

  public async selectStability(levels: readonly Stability[]): Promise<Stability | undefined> {
    const stability = await select({
      message: 'Select the stability level of the SDK:',
      initialValue: levels[0],
      options: levels.map((level) => ({ value: level, label: `${level}` }))
    });

    if (isCancel(stability)) {
      return undefined;
    }

    return stability;
  }

  public noStabilitySelected() {
    log.error('No stability level was selected.');
  }

  public async includeTests(): Promise<boolean | undefined> {
    const includeTests = await confirm({
      message: "Also generate the SDK's tests project? Without it, tests generated earlier are removed.",
      initialValue: false
    });

    if (isCancel(includeTests)) {
      return undefined;
    }

    return includeTests;
  }

  public noTestsChoiceMade() {
    log.error('No choice was made about the tests project.');
  }

  public async inputVersion(): Promise<SemVersion | undefined> {
    const version = await text({
      message: 'Enter version to publish (e.g. 1.0.0):',
      validate: (value) => {
        if (!value) return 'Version is required.';
        if (SemVersion.tryCreate(value).isErr())
          return 'Please enter a valid version in the format major.minor.patch (e.g., 1.0.0).';
      }
    });

    if (isCancel(version)) {
      return undefined;
    }

    const versionResult = SemVersion.tryCreate(version);
    if (versionResult.isErr()) return undefined;
    return versionResult.value;
  }

  public noVersionSpecified() {
    log.error('No version was specified for publishing the SDK.');
  }

  public publishingSummary(publishingSummary: string) {
    log.info(`Ready to publish:` + publishingSummary);
  }

  public async confirmPublishing(): Promise<boolean> {
    // No by default, as the overwrite prompts are: a release cannot be taken back.
    const result = await confirm({ message: 'Do you want to proceed?', initialValue: false });
    if (isCancel(result)) return false;
    return result;
  }

  public publishingCancelled() {
    log.error('Publishing cancelled.');
  }

  public sourceCodeOnlyPublishingNotice() {
    log.info(
      'Version tags will not be created in your Git repository because you have opted to publish Source Code only.'
    );
  }
}
