import { log, spinner } from '@clack/prompts';
import { Result } from 'neverthrow';
import { ServiceError } from '../../infrastructure/service-error.js';
import { sleep } from '../../infrastructure/timer-extensions.js';
import { PublishLogItem } from '../../types/publish-api/publish-log.js';
import { PublishingInfo } from '../../types/publish-api/publishing-info.js';
import { PublishType } from '../../types/publish-api/publishing-profile-item.js';
import { SemVersion } from '../../types/publish/version.js';
import { Language, Stability } from '../../types/sdk/generate.js';
import { noteWrapped, withSpinner } from '../prompt.js';
import { format as f } from '../format.js';
import { PublishingProfile } from '../../types/publish/publishing-profile.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';

export type PublishingOutcome = {
  status: 'succeeded' | 'failed' | 'cancelled';
  approvalUrl: string | null;
};

export class SdkPublishPrompts {
  public publishSdk(fn: Promise<Result<PublishingInfo, ServiceError>>) {
    return withSpinner('Publishing SDK', 'Publishing initiated.', 'SDK Publishing failed.', fn);
  }

  public sdkPublishingServiceError(serviceError: ServiceError) {
    log.error(serviceError.errorMessage);
  }

  public sdkNotZipped(sdkDirectory: DirectoryPath, reason: string) {
    log.error(`The SDK in ${f.path(sdkDirectory)} could not be zipped for upload: ${reason}`);
  }

  /** The generation left conflicts for the developer, so nothing is uploaded until they are gone. */
  public conflictsNotPublished() {
    log.warn('Nothing was published, since the SDK still has conflicts. Rerun once they are resolved and staged.');
  }

  /** The directory holds exactly what a run without the flag uploads. */
  public dryRunNotice(sdk: DirectoryPath, publishingSummary: string): void {
    log.info(
      `The SDK in ${f.path(sdk)} is what a run without ${f.flag('dry-run')} uploads: the files git would commit, ` +
        `so .git, .apimatic and anything its .gitignore excludes stay out. ` +
        `You can publish it by removing the flag. It will be published for the following:` +
        publishingSummary
    );
  }

  public sourceCodeOnlyPublishingNotice() {
    log.info(
      'Version tags will not be created in your Git repository because you have opted to publish Source Code only.'
    );
  }

  /** A publish records itself, and a dry run is the one publish that has nothing to record. */
  public dryRunPluginConfigNotice() {
    const message =
      `Nothing was recorded in ${f.var(APIMATIC_CONFIG_FILE_NAME)} because ${f.flag('dry-run')} does not ` +
      `publish the SDK. Re-run without ${f.flag('dry-run')} to record it.`;
    log.info(message);
  }

  public publishingRunningNotice(publishingSummary: string): void {
    log.info(`Publishing is running for the following:` + publishingSummary);
  }

  public publishingLogsMessage(publishingLogUrl: string) {
    const message = `To track progress and view publishing logs, please visit:
${f.link(publishingLogUrl)}`;
    noteWrapped(message, 'Publishing Logs');
  }

  public approvalNeeded(approvalUrl: string) {
    const message = `Your package was staged on npm and is not public yet.
To publish it, follow this link and approve the staged version:
${f.link(approvalUrl)}`;
    noteWrapped(message, 'Approve on npm');
  }

  public async pollPublishingStatus(
    getSdkPublishingLogFn: () => Promise<Result<PublishLogItem, ServiceError>>
  ): Promise<PublishingOutcome> {
    const TERMINAL_STATES = new Set(['Succeeded', 'Failed', 'Exception', 'InternalError']);
    const POLL_INTERVAL_MS = 10000; // poll after every 10 seconds.

    const waitAbort = new AbortController();
    const spin = spinner({
      onCancel: () => {
        waitAbort.abort();
      },
      cancelMessage: 'Publishing is still running on APIMatic and will continue without the CLI.'
    });

    spin.start('Waiting for publishing status...');

    while (!spin.isCancelled) {
      const publishingLogResult = await getSdkPublishingLogFn();

      if (publishingLogResult.isErr()) {
        spin.stop('Failed to fetch publishing status.', 1);
        return { status: 'failed', approvalUrl: null };
      }

      const { events } = publishingLogResult.value;
      const executionCompleted = events.every((event) => TERMINAL_STATES.has(event.eventType));
      const statusMessage = [...events]
        .sort((a, b) => (a.publishType === 'SourceCode' ? -1 : b.publishType === 'SourceCode' ? 1 : 0))
        .map((event) => {
          const target = event.publishType === 'SourceCode' ? 'Source Code' : 'Package';
          const eventLabels: Record<string, string> = {
            Queued: 'Queued',
            InProgress: 'In Progress',
            Succeeded: event.awaitingApproval ? 'Staged' : 'Published'
          };
          const label = eventLabels[event.eventType] ?? 'Failed';
          return `${target}: [${label}]`;
        })
        .join(' | ');

      if (executionCompleted) {
        const isExecutionSuccessful = events.every((event) => event.eventType === 'Succeeded');
        const stagedEvent = events.find((event) => event.eventType === 'Succeeded' && event.awaitingApproval);
        spin.stop(statusMessage, isExecutionSuccessful ? 0 : 1);
        return {
          status: isExecutionSuccessful ? 'succeeded' : 'failed',
          approvalUrl: stagedEvent?.approvalUrl ?? null
        };
      }

      spin.message(statusMessage);

      const sleepResult = await sleep(POLL_INTERVAL_MS, waitAbort.signal);
      if (sleepResult !== 'ok') {
        return { status: sleepResult, approvalUrl: null };
      }
    }

    return { status: 'cancelled', approvalUrl: null };
  }
}

export interface PublishingDetails {
  profile: PublishingProfile;
  language: Language;
  version: SemVersion;
  publishType: PublishType[];
  stability?: Stability;
  includeTests?: boolean;
}

export function formatPublishingDetails({
  profile,
  language,
  version,
  publishType,
  stability,
  includeTests
}: PublishingDetails): string {
  const targets = [...publishType]
    .map((t) => (t === PublishType.PackagePublishing ? 'Package' : 'Source Code'))
    .join(' + ');

  const level = stability ? `\n  Stability: ${stability}` : '';
  const tests = includeTests ? '\n  Tests:     generated with the SDK' : '';
  return `\n\n  Profile:   ${profile}\n  Language:  ${language}\n  Version:   ${version}\n  Targets:   ${targets}${level}${tests}`;
}
