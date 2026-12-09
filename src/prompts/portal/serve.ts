import { log } from '@clack/prompts';
import { once } from 'node:events';
import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { FilePath } from '../../types/file/filePath.js';
import { UrlPath } from '../../types/file/urlPath.js';
import { MissingArtifacts } from '../../types/portal/generated-pages.js';
import { NAVIGATION_FILE_NAME } from '../../types/portal/portal-navigation.js';
import { ContentProblem, PortalSourceProblem, WatchedSource } from '../../types/portal/portal-source.js';
import { ConfigShown } from '../../types/portal/preview-config.js';
import { ContentShown } from '../../types/portal/preview-content.js';
import { SpecsShown } from '../../types/portal/preview-specs.js';
import { PortalDevServer, PortalDevServerFailure } from '../../infrastructure/portal-dev-server-service.js';
import { listedInProse } from '../../utils/string-utils.js';
import { Result } from 'neverthrow';
import { format as f } from '../format.js';
import { logTail, noteWrapped, withSpinner } from '../prompt.js';
import { describeMissingArtifacts } from './artifacts.js';
import {
  contentPath,
  reportContentNotices,
  reportContentProblems,
  reportHtmlNotices,
  reportSourceProblem,
  specDirectoryOf,
  specPath,
  staticPath
} from './source.js';

const EDITS_NEED_RESTART = 'edits to it need the preview restarted';

const KEPT_UNTIL_FIXED = 'The preview keeps the last working version until you fix this.';

const reportedOnRestart = (mistakes: string) =>
  `a mistake in ${mistakes} is only reported when the preview is restarted`;

export class PortalServePrompts {
  public usingFallbackPort(requestedPort: number, availablePort: number) {
    const message =
      `Port ${f.var(requestedPort.toString())} is already in use. ` +
      `The portal will use port ${f.var(availablePort.toString())} instead.`;
    log.step(message);
  }

  /** The first start of a project pre-bundles dependencies and can take a minute. */
  public startPreview(fn: Promise<Result<PortalDevServer, PortalDevServerFailure>>) {
    return withSpinner('Starting the portal preview', 'Portal preview ready.', (failure) => failure.message, fn, {
      indicator: 'timer'
    });
  }

  public startFailed(output: string) {
    const tail = logTail(output);
    if (tail.length > 0) {
      log.message(tail);
    }
  }

  public portalServed(url: UrlPath) {
    log.message(`The portal is running at ${f.link(url.toString())}`);
    // Every other change that needs a restart is told when it is saved.
    noteWrapped(
      [
        'Changes show here as you save.',
        `Restart after adding or removing a page, or changing the path in ${f.var('portal.site.url')}.`,
        'Press CTRL+C to stop.'
      ].join('\n'),
      'Live preview'
    );
  }

  public configShown({ applied, notices }: ConfigShown, saved: WatchedSource, sourceDirectory: DirectoryPath) {
    if (applied) {
      log.success(`Applied the changes to ${describeWatched(saved, sourceDirectory).name}.`);
    }
    reportHtmlNotices(notices, sourceDirectory);
  }

  public configRejected(problem: PortalSourceProblem, sourceDirectory: DirectoryPath) {
    reportSourceProblem(problem, sourceDirectory);
    log.message(KEPT_UNTIL_FIXED);
  }

  // The artifacts are fetched once, before the preview starts.
  public editNeedsRestart(missing: MissingArtifacts) {
    log.warn(
      `This edit to ${f.var(APIMATIC_CONFIG_FILE_NAME)} needs ${describeMissingArtifacts(missing)}, which the ` +
        `preview was started without. Restart the preview to fetch them; until then it keeps showing what ` +
        `it last accepted.`
    );
  }

  /** Vite reads its public directory once, and a missing one is served as none. */
  public staticDirectoryNotServed(sourceDirectory: DirectoryPath) {
    const message =
      `${staticPath(sourceDirectory)} did not exist when the preview started, so the files ` +
      `in it are not served. Restart the preview to show them.`;
    log.warn(message);
  }

  public contentRejected(problems: ContentProblem[], sourceDirectory: DirectoryPath) {
    reportContentProblems(problems, sourceDirectory);
    log.message(KEPT_UNTIL_FIXED);
  }

  public contentShown({ fixed, notices }: ContentShown, sourceDirectory: DirectoryPath) {
    if (fixed) {
      this.fixed({ kind: 'content' }, sourceDirectory);
    }
    reportContentNotices(notices, sourceDirectory);
  }

  public specRejected(problem: PortalSourceProblem, sourceDirectory: DirectoryPath) {
    reportSourceProblem(problem, sourceDirectory);
    log.message('The preview shows what it can still read until you fix this.');
  }

  public specsShown({ fixed, change }: SpecsShown, sourceDirectory: DirectoryPath) {
    if (fixed) {
      this.fixed({ kind: 'spec' }, sourceDirectory);
    }
    if (change === null) {
      return;
    }
    const specDirectory = specDirectoryOf(sourceDirectory);
    const changes = [
      filesAre(change.added, 'now read', specDirectory),
      filesAre(change.removed, 'no longer read', specDirectory)
    ].filter((each) => each !== null);
    if (changes.length === 0) {
      log.success(
        `The documents read from ${specPath(sourceDirectory)} are the ones the preview started with again; ` +
          'it no longer needs a restart.'
      );
      return;
    }
    log.warn(
      `The documents read from ${specPath(sourceDirectory)} are not the ones the preview started with: ` +
        `${changes.join(', and ')}.`
    );
    log.message(
      'Restart the preview to match them; until then it shows the ones it started with that are still there.'
    );
  }

  public notWatched(watched: WatchedSource, reason: string, sourceDirectory: DirectoryPath) {
    const { name, untilRestart } = describeWatched(watched, sourceDirectory);
    log.warn(`${name} cannot be watched (${reason}), so ${untilRestart}.`);
  }

  public watchFailed(watched: WatchedSource, reason: string, sourceDirectory: DirectoryPath) {
    const { name, untilRestart } = describeWatched(watched, sourceDirectory);
    log.warn(`${name} is no longer watched (${reason}), so ${untilRestart}.`);
  }

  public notChecked(watched: WatchedSource, reason: string, sourceDirectory: DirectoryPath) {
    const { name } = describeWatched(watched, sourceDirectory);
    log.warn(`The changes to ${name} could not be checked: ${reason}`);
  }

  public notApplied(watched: WatchedSource, reason: string, sourceDirectory: DirectoryPath) {
    const { name } = describeWatched(watched, sourceDirectory);
    log.warn(`The changes to ${name} could not be applied to the preview: ${reason}`);
  }

  public stopping() {
    log.info('Stopping the portal preview.');
  }

  /** The preview stopped on its own: whatever it printed on the way out is the explanation. */
  public previewStopped(output: string) {
    log.error('The portal preview stopped unexpectedly.');
    const tail = logTail(output);
    if (tail.length > 0) {
      log.message(tail);
    }
  }

  public async blockExecution() {
    await Promise.race([once(process, 'SIGINT'), once(process, 'SIGTERM')]);
  }

  private fixed(watched: WatchedSource, sourceDirectory: DirectoryPath) {
    log.success(`${describeWatched(watched, sourceDirectory).name} is fixed; a build would accept it again.`);
  }
}

/** How a message names what is watched, and what is lost until a restart while it is not. */
function describeWatched(
  watched: WatchedSource,
  sourceDirectory: DirectoryPath
): { name: string; untilRestart: string } {
  switch (watched.kind) {
    case 'files':
      return {
        name: listedInProse(watched.files.map((file) => f.var(file.relativeTo(sourceDirectory)))),
        untilRestart: EDITS_NEED_RESTART
      };
    case 'content':
      return {
        name: contentPath(sourceDirectory),
        untilRestart: reportedOnRestart(`a page or a ${f.var(NAVIGATION_FILE_NAME)}`)
      };
    case 'spec':
      return { name: specPath(sourceDirectory), untilRestart: reportedOnRestart('a specification') };
  }
}

function filesAre(files: FilePath[], state: string, specDirectory: DirectoryPath): string | null {
  if (files.length === 0) {
    return null;
  }
  const names = listedInProse(files.map((file) => f.var(file.relativeTo(specDirectory))));
  return `${names} ${files.length === 1 ? 'is' : 'are'} ${state}`;
}
