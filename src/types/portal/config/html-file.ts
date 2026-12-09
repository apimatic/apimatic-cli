import { err, ok } from 'neverthrow';
import { DirectoryPath } from '../../file/directoryPath.js';
import { FilePath } from '../../file/filePath.js';
import { CONTENT_DIRECTORY_NAME, SPEC_DIRECTORY_NAME, STATIC_DIRECTORY_NAME } from '../../project-layout.js';
import { isPlainName, Parsed, sourcePathNames } from './fields.js';

/** The folders of `src` the build already reads in a way of its own. */
const TAKEN_FOLDERS = [STATIC_DIRECTORY_NAME, SPEC_DIRECTORY_NAME, CONTENT_DIRECTORY_NAME];

// The file's own contents, or where a website keeps them: what the setting is most often taken to hold.
const WEB_ADDRESS_STARTS = ['//', 'http://', 'https://'];
const isHtmlOrWebAddress = (written: string): boolean =>
  written.includes('<') || WEB_ADDRESS_STARTS.some((start) => written.toLowerCase().startsWith(start));

/** A file of HTML the block names inside `src`, which the portal shows as its header or its footer. */
export class HtmlFile {
  private constructor(
    private readonly relativePath: string,
    /** The setting that names the file, for the report when it is missing. */
    private readonly setting: string
  ) {}

  /** Each of the likeliest mistakes is told in its own words; any other, by the rule the path keeps. */
  public static parse(value: unknown, path: string, example: string): Parsed<HtmlFile> {
    const notAnHtmlFile = `'${path}' must be the path of an HTML file, for example '${example}'.`;
    if (typeof value !== 'string' || value.trim() === '') {
      return err([notAnHtmlFile]);
    }
    const written = value.trim();
    if (isHtmlOrWebAddress(written)) {
      return err([`'${path}' must be the path of an HTML file, not HTML or a web address, for example '${example}'.`]);
    }
    const names = sourcePathNames(written);
    // A colon names a drive on Windows, where the path would then leave `src` as `..` does.
    if (names[0] === '' || names.some((name) => name === '..' || name.includes(':'))) {
      return err([`'${path}' must be a path relative to 'src', for example '${example}'.`]);
    }
    // In any case: Windows and macOS open `Static/` as `static/`.
    const takenFolder = TAKEN_FOLDERS.find((folder) => folder === names[0].toLowerCase());
    if (takenFolder !== undefined) {
      return err([
        `'${path}' cannot name a file in '${takenFolder}'. Move the file to another folder in 'src', for example ` +
          `'${example}'.`
      ]);
    }
    const relativePath = names.join('/');
    if (!names.every(isPlainName) || !relativePath.toLowerCase().endsWith('.html')) {
      return err([notAnHtmlFile]);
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
