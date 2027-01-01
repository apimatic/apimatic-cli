import { stripVTControlCharacters } from 'node:util';
import { execa } from 'execa';
import { err, ok, Result } from 'neverthrow';
import { DirectoryPath } from '../types/file/directoryPath.js';
import { FileName } from '../types/file/fileName.js';
import { FilePath } from '../types/file/filePath.js';
import { SHELL_FILE_NAME } from '../types/portal-context.js';
import { FileService } from './file-service.js';
import { CONTENT_COPY_DIRECTORY_NAME, PortalProjectPaths, PortalProjectService } from './portal-project-service.js';

const HOME_PAGE = 'index.html';

// What React writes in place of a part of a page that threw while the server rendered it: the build passes all the same.
const UNRENDERED_MARKER = '<!--$!-->';

export interface PortalBuildFailure {
  message: string;
  /** Combined output of the build, written next to the portal so it can be reported. */
  log: string;
}

export interface PortalBuildResult {
  /** Directory holding the finished static site. */
  output: DirectoryPath;
  pageCount: number;
  /**
   * The pages that threw while the server rendered them, by the address each is served at. Each is written without
   * its content: a browser renders it again, which a page that only needs the browser passes and a broken one fails.
   */
  unrenderedPages: string[];
  /** What those pages threw, as the build printed it. */
  renderErrors: string[];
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

    const authorsOwn = await staticFiles(this.fileService, project.staticSource);
    const pages = await writtenPages(this.fileService, output, authorsOwn);
    if (pages === null) {
      return err({ message: 'The portal build output could not be read.', log });
    }
    if (pages.count === 0) {
      return err({ message: 'The portal build produced no pages.', log });
    }

    const unrenderedPages = addressesOf(pages.unrendered, output);
    // Read only for such a build: one whose pages all rendered may print a stack trace for something else.
    const renderErrors = unrenderedPages.length > 0 ? thrownIn(log) : [];
    return ok({ output, pageCount: pages.count, unrenderedPages, renderErrors });
  }
}

/** How many pages the build wrote, and which of them hold the mark of a part that did not render; null where the site cannot be read. */
async function writtenPages(
  fileService: FileService,
  output: DirectoryPath,
  authorsOwn: Set<string>
): Promise<{ count: number; unrendered: FilePath[] } | null> {
  try {
    const directory = await fileService.getDirectory(output);
    const isPage = (file: FilePath) => file.name().hasExtension('.html') && !file.name().is(SHELL_FILE_NAME);
    const pages = directory.getAllFiles().filter(isPage);
    const unrendered: FilePath[] = [];
    // One at a time, so a portal of thousands of pages is never held in memory at once.
    for (const page of pages) {
      // The author's own file is no page of the portal's: a React app exported into `static/` holds the mark too.
      const isPortals = !authorsOwn.has(page.relativeTo(output));
      if (isPortals && (await fileService.getContents(page)).includes(UNRENDERED_MARKER)) {
        unrendered.push(page);
      }
    }
    return { count: pages.length, unrendered };
  } catch {
    return null;
  }
}

/** Each file of the source's `static/` by its place there, which is its place in the site: the build copies them as they are. */
async function staticFiles(fileService: FileService, staticSource: DirectoryPath | null): Promise<Set<string>> {
  if (staticSource === null) {
    return new Set();
  }
  try {
    const files = (await fileService.getDirectory(staticSource)).getAllFiles();
    return new Set(files.map((file) => file.relativeTo(staticSource)));
  } catch {
    return new Set();
  }
}

/** Each page by the address it is served at, `/guides/intro` for `guides/intro/index.html`. */
function addressesOf(pages: FilePath[], output: DirectoryPath): string[] {
  return (
    pages
      .map((page) => {
        const file = page.relativeTo(output);
        return `/${page.name().is(HOME_PAGE) ? file.slice(0, -HOME_PAGE.length - 1) : file}`;
      })
      // By code point, as `DirectoryPath.compare` is: the same order on every machine, whatever its locale.
      .sort((left, right) => (left < right ? -1 : Number(left > right)))
  );
}

/** Each error the build printed with a stack trace under it, once: the server prints what a page throws that way. */
function thrownIn(log: string): string[] {
  const lines = stripVTControlCharacters(log)
    .split('\n')
    .map((line) => line.trimEnd());
  const isFrame = (line = '') => line !== line.trimStart() && line.trimStart().startsWith('at ');
  const thrown = lines.flatMap((line, index) => {
    if (line === '' || isFrame(line) || !isFrame(lines[index + 1])) {
      return [];
    }
    // A message of several lines is taken from the line that names the error, where the lines above lead to one.
    let first = index;
    while (first > 0 && !namesError(lines[first]) && lines[first - 1] !== '' && !isFrame(lines[first - 1])) {
      first -= 1;
    }
    return [lines.slice(namesError(lines[first]) ? first : index, index + 1).join('\n')];
  });
  return [...new Set(thrown)];
}

/** `Error: …` or `TypeError: …`: the name an error is printed under, ahead of its message. */
function namesError(line: string): boolean {
  const name = line.slice(0, Math.max(0, line.indexOf(':')));
  return name.endsWith('Error') && !name.includes(' ');
}

// The build reads a copy of the pages, in a temporary directory; a reader knows each page by its place in the source.
function namingSource(log: string, { projectDirectory, contentSource }: PortalProjectPaths): string {
  if (contentSource === null) {
    return log;
  }
  const copy = projectDirectory.join(CONTENT_COPY_DIRECTORY_NAME);
  return log.replaceAll(copy.toString(), contentSource.toString()).replaceAll(copy.toPosix(), contentSource.toPosix());
}
