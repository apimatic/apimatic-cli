import { err, ok } from 'neverthrow';
import { DirectoryPath } from '../../file/directoryPath.js';
import { FilePath } from '../../file/filePath.js';
import { CONTENT_DIRECTORY_NAME, SPEC_DIRECTORY_NAME, STATIC_DIRECTORY_NAME } from '../../project-layout.js';
import { isPlainName, Parsed, quotedList, sourcePathNames } from './fields.js';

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
    if (typeof value !== 'string' || value.trim() === '') {
      return err([
        `'${path}' must be the path of an HTML file, for example '${example}'. To show none, remove the setting.`
      ]);
    }
    const written = value.trim();
    if (isHtmlOrWebAddress(written)) {
      return err([
        `'${path}' takes the path of a file, not HTML or a web address. Put the HTML in a file in 'src' and name ` +
          `the file, for example '${example}'.`
      ]);
    }
    const names = sourcePathNames(written);
    // A colon names a drive on Windows, where the path would then leave `src` as `..` does.
    if (names[0] === '' || names.some((name) => name === '..' || name.includes(':'))) {
      return err([
        `'${path}' must be a path inside 'src', written from 'src' with no leading slash, for example '${example}'.`
      ]);
    }
    // In any case: Windows and macOS open `Static/` as `static/`.
    const takenFolder = TAKEN_FOLDERS.find((folder) => folder === names[0].toLowerCase());
    if (takenFolder !== undefined) {
      return err([
        `'${path}' names a file in '${takenFolder}', a folder the portal reads in its own way. Move the file to ` +
          `another folder of 'src', for example '${example}'.`
      ]);
    }
    const relativePath = names.join('/');
    if (!names.every(isPlainName) || !relativePath.toLowerCase().endsWith('.html')) {
      return err([
        `'${path}' must be a path relative to 'src' ending in '.html', outside ${quotedList(TAKEN_FOLDERS)}, ` +
          `for example '${example}'.`
      ]);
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
