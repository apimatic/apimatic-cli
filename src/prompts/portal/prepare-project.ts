import { log } from '@clack/prompts';
import { Result } from 'neverthrow';
import { ServiceError } from '../../infrastructure/service-error.js';
import { PortalAuthorizationFailure } from '../../infrastructure/services/portal-authorization-service.js';
import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { FileName } from '../../types/file/fileName.js';
import { FileProblem } from '../../types/file/file-problem.js';
import { FilePath } from '../../types/file/filePath.js';
import { MCP_FILE_NAME, McpFinding } from '../../types/plugin/mcp-servers-file.js';
import { SharedEndpoint, UnplacedSamples } from '../../types/portal/code-samples.js';
import { ContentNotices } from '../../types/portal/content-notices.js';
import { MissingArtifacts } from '../../types/portal/generated-pages.js';
import { PortalArtifacts } from '../../types/portal/portal-artifacts.js';
import { HtmlFileNotice, PortalSourceProblem } from '../../types/portal/portal-source.js';
import { plural } from '../../utils/string-utils.js';
import { format as f } from '../format.js';
import { MCP_SWITCH, mcpFindingSentences } from '../plugin/mcp.js';
import { notZippedForUpload } from '../prompt.js';
import { describeMissingArtifacts, generateArtifacts } from './artifacts.js';
import { reportAuthorizationFailure } from './authorization.js';
import { reportSharedEndpoints, reportUnplacedSamples } from './code-samples.js';
import {
  reportContentNotices,
  reportHtmlNotices,
  reportLeftOutSpecs,
  reportShadowedFiles,
  reportSourceProblem,
  reportUnmergedSpecs
} from './source.js';

/** What both `portal generate` and `portal serve` say while the project they share is prepared. */
export class PreparePortalProjectPrompts {
  public runtimeUnsupported(reason: string) {
    log.error(reason);
  }

  public networkShareUnsupported(sourceDirectory: DirectoryPath) {
    log.error(
      `A portal can't be built or previewed from a network share, and ${f.path(sourceDirectory)} is on one. ` +
        `Copy the folder to a local drive, or map the share to a drive letter, and use that path instead.`
    );
  }

  public authorizationFailed(failure: PortalAuthorizationFailure) {
    reportAuthorizationFailure(failure);
  }

  /** The portal reports its own page views, so a GA4 stream that also counts history changes counts each page twice. */
  public googleAnalyticsCountsPageChanges() {
    const message =
      `Google Analytics is set, so the portal sends its own page views. In GA4, turn off the stream's ` +
      `"Page changes based on browser history events" (Admin → Data streams → your stream → Enhanced ` +
      `measurement → Page views → advanced settings), or every page change counts twice. ` +
      `See the analytics page on ${f.link('https://docs.apimatic.io/v4/')}.`;
    log.warn(message);
  }

  public buildingWithoutSdks() {
    log.info(`No SDK languages in ${f.var(APIMATIC_CONFIG_FILE_NAME)}: building a portal without SDKs.`);
  }

  public sourceNotZipped(problem: FileProblem, sourceDirectory: DirectoryPath) {
    log.error(notZippedForUpload(sourceDirectory, problem.reason));
  }

  public mcpFileMissing(path: FilePath) {
    const message =
      `${f.var(APIMATIC_CONFIG_FILE_NAME)} turns MCP servers on for the portal's context plugin, but ` +
      `${f.var(MCP_FILE_NAME)} was not found at ${f.path(path)}. Add the file, or set ${f.var(MCP_SWITCH)} to false.`;
    log.error(message);
  }

  public mcpFileInvalid(path: FilePath, findings: readonly McpFinding[]) {
    const message = `${f.var(MCP_FILE_NAME)} at ${f.path(path)} cannot be used:`;
    log.error([message, ...mcpFindingSentences(findings)].join('\n'));
  }

  public mcpServersFound(count: number) {
    const found = plural(count, 'MCP server');
    log.info(`Found ${found} in ${f.var(MCP_FILE_NAME)} for the portal's context plugin.`);
  }

  public literalSecrets(fields: readonly string[]) {
    if (fields.length === 0) {
      return;
    }
    const message =
      `These settings hold a literal value, which is published with the portal's context plugin. ` +
      `Use ${f.var('${VAR}')} to keep a secret out of it:`;
    log.warn([message, ...fields.map((field) => f.var(field))].join('\n'));
  }

  public generateArtifacts(fn: Promise<Result<PortalArtifacts, ServiceError>>) {
    return generateArtifacts(fn);
  }

  public sourceProblem(problem: PortalSourceProblem, sourceDirectory: DirectoryPath) {
    reportSourceProblem(problem, sourceDirectory);
    const noPortalBlock =
      problem.kind === 'missingConfig' || (problem.kind === 'invalidConfig' && problem.missingPortal);
    if (noPortalBlock) {
      log.message(
        `Run ${f.cmdAlt('apimatic', 'quickstart')} in an empty directory with a sample spec to see an example of ` +
          `a valid portal.`
      );
    }
  }

  public filesShadowedByStatic(shadowed: FileName[]) {
    reportShadowedFiles(shadowed);
  }

  public contentNotices(notices: ContentNotices, sourceDirectory: DirectoryPath) {
    reportContentNotices(notices, sourceDirectory);
  }

  public htmlNotices(notices: HtmlFileNotice[], sourceDirectory: DirectoryPath) {
    reportHtmlNotices(notices, sourceDirectory);
  }

  public unmergedSpecs(files: FilePath[], sourceDirectory: DirectoryPath) {
    reportUnmergedSpecs(files, sourceDirectory);
  }

  public leftOutSpecs(files: FilePath[], sourceDirectory: DirectoryPath) {
    reportLeftOutSpecs(files, sourceDirectory);
  }

  public sharedEndpoints(shared: SharedEndpoint[], sourceDirectory: DirectoryPath) {
    reportSharedEndpoints(shared, sourceDirectory);
  }

  public unplacedSamples(unplaced: UnplacedSamples[], sourceDirectory: DirectoryPath) {
    reportUnplacedSamples(unplaced, sourceDirectory);
  }

  // A run delivers everything or nothing, so a gap is the server's, and trying again is the fix.
  public artifactsIncomplete(missing: MissingArtifacts) {
    log.error(
      `The portal artifacts did not include ${describeMissingArtifacts(missing)}, which the portal's pages ` +
        `need. Try again, and if it keeps happening, reach out to our team at ${f.var('support@apimatic.io')}.`
    );
  }
}
