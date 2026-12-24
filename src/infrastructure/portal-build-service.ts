import { stripVTControlCharacters } from 'node:util';
import { execa } from 'execa';
import { err, ok, Result } from 'neverthrow';
import { DirectoryPath } from '../types/file/directoryPath.js';
import { FileName } from '../types/file/fileName.js';
import { FilePath } from '../types/file/filePath.js';
import { SHELL_FILE_NAME } from '../types/portal-context.js';
import { listedInProse } from '../utils/string-utils.js';
import { FileService } from './file-service.js';
import { CONTENT_COPY_DIRECTORY_NAME, PortalProjectPaths, PortalProjectService } from './portal-project-service.js';

const HOME_PAGE = 'index.html';

// What React writes in place of a part of a page that threw while the server rendered it: the build passes all the same.
const UNRENDERED_MARKER = '<!--$!-->';

// One broken component stops every page that uses it, so a failure names the first few pages and errors of many.
const NAMED_PAGES = 5;

export interface PortalBuildFailure {
  message: string;
  /** Combined output of the build, written next to the portal so it can be reported. */
  log: string;
  /** What the pages that did not render threw. Such a build passes, so its log ends with its pages, not with these. */
  renderErrors?: string[];
}

export interface PortalBuildResult {
  /** Directory holding the finished static site. */
  output: DirectoryPath;
  pageCount: number;
}

export class PortalBuildService {
  private readonly fileService = new FileService();
  private readonly projectService = new PortalProjectService();

  public async build(project: PortalProjectPaths): Promise<Result<PortalBuildResult, PortalBuildFailure>> {
    const distDirectory = project.projectDirectory.join('dist');
    await this.fileService.deleteDirectory(distDirectory);

    // Run in a child process so a build crash or out-of-memory cannot take the CLI with it.
    const result = await execa(process.execPath, [project.viteBinary.toString(), 'build'], {
      cwd: project.projectDirectory.toString(),
      env: this.projectService.childEnvironment(),
      extendEnv: false,
      all: true,
      reject: false
    });

    const log = namingSource(result.all ?? '', project);
    if (result.exitCode !== 0) {
      return err({ message: 'The portal build failed.', log });
    }

    const output = distDirectory.join('client');
    if (!(await this.fileService.fileExists(new FilePath(output, new FileName(HOME_PAGE))))) {
      return err({ message: 'The portal build produced no home page.', log });
    }

    const pages = await this.writtenPages(output);
    if (pages === null) {
      return err({ message: 'The portal build output could not be read.', log });
    }
    if (pages.count === 0) {
      return err({ message: 'The portal build produced no pages.', log });
    }
    if (pages.unrendered.length > 0) {
      const message = `The portal build could not render ${namedPages(pages.unrendered, output)}.`;
      return err({ message, log, renderErrors: thrownIn(log) });
    }

    return ok({ output, pageCount: pages.count });
  }

  private async writtenPages(output: DirectoryPath): Promise<{ count: number; unrendered: FilePath[] } | null> {
    try {
      const directory = await this.fileService.getDirectory(output);
      const isPage = (file: FilePath) => file.name().hasExtension('.html') && !file.name().is(SHELL_FILE_NAME);
      const pages = directory.getAllFiles().filter(isPage);
      const unrendered: FilePath[] = [];
      // One at a time, so a portal of thousands of pages is never held in memory at once.
      for (const page of pages) {
        if ((await this.fileService.getContents(page)).includes(UNRENDERED_MARKER)) {
          unrendered.push(page);
        }
      }
      return { count: pages.length, unrendered };
    } catch {
      return null;
    }
  }
}

/** Each page by the address it is served at, `/guides/intro` for `guides/intro/index.html`. */
function namedPages(pages: FilePath[], output: DirectoryPath): string {
  const addresses = pages
    .map((page) => {
      const file = page.relativeTo(output);
      return `/${page.name().is(HOME_PAGE) ? file.slice(0, -HOME_PAGE.length - 1) : file}`;
    })
    // By code point, as `DirectoryPath.compare` is: the same order on every machine, whatever its locale.
    .sort((left, right) => (left < right ? -1 : Number(left > right)));
  const rest = addresses.length - NAMED_PAGES;
  return listedInProse(rest > 0 ? [...addresses.slice(0, NAMED_PAGES), `${rest} more`] : addresses);
}

/** Each error the build printed with a stack trace under it, once: the server prints what a page throws that way. */
function thrownIn(log: string): string[] {
  const lines = stripVTControlCharacters(log)
    .split('\n')
    .map((line) => line.trimEnd());
  const isFrame = (line = '') => line !== line.trimStart() && line.trimStart().startsWith('at ');
  const thrown = lines.filter((line, index) => line !== '' && !isFrame(line) && isFrame(lines[index + 1]));
  return [...new Set(thrown)].slice(0, NAMED_PAGES);
}

// The build reads a copy of the pages, in a temporary directory; a reader knows each page by its place in the source.
function namingSource(log: string, { projectDirectory, contentSource }: PortalProjectPaths): string {
  if (contentSource === null) {
    return log;
  }
  const copy = projectDirectory.join(CONTENT_COPY_DIRECTORY_NAME);
  return log.replaceAll(copy.toString(), contentSource.toString()).replaceAll(copy.toPosix(), contentSource.toPosix());
}
