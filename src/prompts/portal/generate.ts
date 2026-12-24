import { isCancel, confirm, log } from '@clack/prompts';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { FilePath } from '../../types/file/filePath.js';
import { PortalBuildFailure, PortalBuildResult } from '../../infrastructure/portal-build-service.js';
import { NOT_FOUND_FILE_NAME, PortalSaveProblem, ZIP_FILE_NAME } from '../../types/portal-context.js';
import { SiteAddress } from '../../types/portal/config/site-address.js';
import { Result } from 'neverthrow';
import { format as f } from '../format.js';
import { logTail, noteWrapped, withSpinner } from '../prompt.js';
import { listedInProse, plural } from '../../utils/string-utils.js';

// One broken component stops every page that uses it, so a warning names the first few pages and errors of many.
const NAMED_PAGES = 5;

function describeSaveProblem(problem: PortalSaveProblem): string {
  switch (problem.kind) {
    case 'stagingFailed':
      return `The portal could not be written (${problem.reason}). The previous portal is unchanged.`;
    case 'replaceFailed':
      return (
        `The previous portal could not be replaced (${problem.reason}). ` +
        `Whatever could not be moved into place is still at ${f.path(problem.stagedAt)}; move it up a level by hand.`
      );
  }
}

export class PortalGeneratePrompts {
  public async overwritePortal(directory: DirectoryPath): Promise<boolean> {
    const overwrite = await confirm({
      message: `The destination ${f.path(directory)} is not empty, do you want to overwrite?`,
      initialValue: false
    });

    if (isCancel(overwrite)) {
      return false;
    }

    return overwrite;
  }

  public directoryCannotBeSame(directory: DirectoryPath) {
    const message = `The ${f.var('src')} and ${f.var('portal')} directories must be different. Current value: ${f.path(
      directory
    )}`;
    log.error(message);
  }

  public portalDirectoryNotEmpty() {
    log.error('Please enter a different destination folder or remove the existing files and try again.');
  }

  public destinationContainsSource(sourceDirectory: DirectoryPath, portalDirectory: DirectoryPath) {
    const message =
      `The destination ${f.path(portalDirectory)} contains your source directory ` +
      `${f.path(sourceDirectory)}, and everything in the destination is replaced by the ` +
      `generated portal. Choose a destination outside it, such as ` +
      `${f.flag('destination', './portal')}.`;
    log.error(message);
  }

  /**
   * A portal build runs for tens of seconds with no output of its own, so the spinner
   * carries an elapsed timer rather than a static message.
   */
  public buildPortal(fn: Promise<Result<PortalBuildResult, PortalBuildFailure>>) {
    return withSpinner(
      'Building the portal',
      ({ pageCount }) => `Built ${plural(pageCount, 'page')}.`,
      (failure) => failure.message,
      fn,
      { indicator: 'timer' }
    );
  }

  /** Such a build passes: a browser renders each page again, which one that only needs the browser gets through. */
  public pagesNotRendered(pages: string[], errors: string[]) {
    if (pages.length === 0) {
      return;
    }
    const rest = pages.length - NAMED_PAGES;
    const named = pages.slice(0, NAMED_PAGES).map(f.var);
    const names = listedInProse(rest > 0 ? [...named, `${rest} more`] : named);
    const [subject, possessive, again, failing] =
      pages.length === 1 ? ['the page is', 'its', 'it', 'it fails'] : ['these pages are', 'their', 'each', 'one fails'];
    log.warn(
      `The build could not render ${names}, so ${subject} published without ${possessive} content. ` +
        `A reader's browser renders ${again} again, and shows an error in place of the portal if ${failing} there too.`
    );
    if (errors.length > 0) {
      log.message(errors.slice(0, NAMED_PAGES).join('\n'));
    }
  }

  public buildFailed(output: string, logPath: FilePath | null) {
    const tail = logTail(output);
    if (tail.length > 0) {
      log.message(tail);
    }
    if (logPath === null) {
      log.error('The full build log could not be written beside the portal.');
    } else {
      log.error(`The full build log is at ${f.path(logPath)}.`);
    }
  }

  public savePortal(fn: Promise<Result<void, PortalSaveProblem>>) {
    return withSpinner('Writing the portal', 'Portal written.', describeSaveProblem, fn);
  }

  public portalGenerated(portal: DirectoryPath) {
    log.info(`Portal artifacts can be found at ${f.path(portal)}.`);
  }

  public nextSteps(portal: DirectoryPath, zipped: boolean, site: SiteAddress | null) {
    if (site === null || !site.hasPath()) {
      const upload = zipped
        ? `Unpack ${f.var(ZIP_FILE_NAME)} in ${f.path(portal)} onto any static host.`
        : `Upload the contents of ${f.path(portal)} to any static host.`;
      const message = `${upload}\nConfigure ${f.var(NOT_FOUND_FILE_NAME)} as the error document so deep links resolve.`;
      noteWrapped(message, 'Next steps');
      return;
    }

    const served = f.link(site.addressOf('/'));
    const upload = zipped
      ? `Unpack ${f.var(ZIP_FILE_NAME)} in ${f.path(portal)} so its contents are served at ${served}.`
      : `Upload the contents of ${f.path(portal)} so they are served at ${served}.`;
    const sitemapLine = `Sitemap: ${site.addressOf('/sitemap.xml')}`;
    const message = [
      upload,
      `To check the portal locally, serve it under ${f.var(site.path())}: from the root of a local server, its ` +
        'pages load without their styles and scripts.',
      `Serve ${f.var(NOT_FOUND_FILE_NAME)} for missing pages under ${f.var(site.path())}, so deep links resolve.`,
      `Crawlers read ${f.var('robots.txt')} only at the root of a host, so none is generated. If you control the ` +
        `root, add ${f.var(sitemapLine)} to its ${f.var('robots.txt')}.`
    ].join('\n');
    noteWrapped(message, 'Next steps');
  }
}
