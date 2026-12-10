import { err, ok } from 'neverthrow';
import { DirectoryPath } from '../../file/directoryPath.js';
import { FilePath } from '../../file/filePath.js';
import {
  CONTENT_DIRECTORY_NAME,
  SOURCE_DIRECTORY_NAME,
  SPEC_DIRECTORY_NAME,
  STATIC_DIRECTORY_NAME
} from '../../project-layout.js';
import { isPlainName, Parsed, sourcePathNames } from './fields.js';

/** The folders of `src` the build already reads in a way of its own. */
const TAKEN_FOLDERS = [STATIC_DIRECTORY_NAME, SPEC_DIRECTORY_NAME, CONTENT_DIRECTORY_NAME];

// Where the docs save the header and footer files.
const SUGGESTED_FOLDER = 'components';

// The file's own contents, or where a website keeps them: what the setting is most often taken to hold.
const WEB_ADDRESS_STARTS = ['//', 'http://', 'https://'];
const isHtmlOrWebAddress = (written: string): boolean =>
  written.includes('<') || WEB_ADDRESS_STARTS.some((start) => written.toLowerCase().startsWith(start));

/** Whether a `..` among the names climbs above the folder they start in, as in `../x` or `a/../../x`. */
function climbsOut(names: string[]): boolean {
  let depth = 0;
  for (const name of names) {
    depth += name === '..' ? -1 : Number(isPlainName(name));
    if (depth < 0) {
      return true;
    }
  }
  return false;
}

/** A file of HTML the block names inside `src`, which the portal shows as its header or its footer. */
export class HtmlFile {
  private constructor(
    private readonly relativePath: string,
    /** The setting that names the file, for the report when it is missing. */
    private readonly setting: string
  ) {}

  /** Each of the likeliest mistakes is told in its own words; any other, by the rule the path keeps. */
  public static parse(value: unknown, path: string): Parsed<HtmlFile> {
    const notAnHtmlFile = `'${path}' must be the path of an HTML file.`;
    if (typeof value !== 'string') {
      return err([notAnHtmlFile]);
    }
    const written = value.trim();
    if (written === '') {
      return err([`'${path}' is empty.`]);
    }
    if (isHtmlOrWebAddress(written)) {
      return err([`'${path}' must be a file path, not HTML or a URL.`]);
    }
    if (written.startsWith('/') || written.startsWith('\\')) {
      return err([`'${path}' must not start with '/'.`]);
    }
    const names = sourcePathNames(written);
    // A colon names a drive on Windows, where the path would then leave `src` as `..` does.
    if (climbsOut(names) || names.some((name) => name.includes(':'))) {
      return err([`'${path}' must be inside 'src'.`]);
    }
    // In any case: Windows and macOS open `Src/` as `src/`, and `Static/` as `static/`.
    const first = names[0].toLowerCase();
    if (first === SOURCE_DIRECTORY_NAME) {
      return err([`'${path}' must not start with '${SOURCE_DIRECTORY_NAME}/'.`]);
    }
    const takenFolder = TAKEN_FOLDERS.find((folder) => folder === first);
    if (takenFolder !== undefined) {
      return err([`'${path}' can't be in '${takenFolder}'. Move the file to '${SUGGESTED_FOLDER}'.`]);
    }
    const relativePath = names.join('/');
    if (!names.every(isPlainName)) {
      return err([notAnHtmlFile]);
    }
    if (!relativePath.toLowerCase().endsWith('.html')) {
      return err([`'${path}' must end in '.html'.`]);
    }
    return ok(new HtmlFile(relativePath, path));
  }

  public resolveIn(sourceDirectory: DirectoryPath): FilePath {
    return FilePath.resolve(sourceDirectory, this.relativePath);
  }

  public settingPath(): string {
    return this.setting;
  }

  public isEqual(other: HtmlFile): boolean {
    return this.relativePath === other.relativePath;
  }
}
