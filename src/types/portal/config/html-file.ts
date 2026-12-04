import { err, ok } from 'neverthrow';
import { DirectoryPath } from '../../file/directoryPath.js';
import { FilePath } from '../../file/filePath.js';
import { CONTENT_DIRECTORY_NAME, SPEC_DIRECTORY_NAME, STATIC_DIRECTORY_NAME } from '../../project-layout.js';
import { nonEmptyString, Parsed, quotedList } from './fields.js';

/** The folders of `src` the build already reads in a way of its own. */
const TAKEN_FOLDERS = [STATIC_DIRECTORY_NAME, SPEC_DIRECTORY_NAME, CONTENT_DIRECTORY_NAME];

/** A file of HTML the block names inside `src`, which the portal shows as its header or its footer. */
export class HtmlFile {
  private constructor(
    private readonly relativePath: string,
    /** The setting that names the file, for the report when it is missing. */
    private readonly setting: string
  ) {}

  public static parse(value: unknown, path: string, example: string): Parsed<HtmlFile> {
    return nonEmptyString(value, path).andThen((written): Parsed<HtmlFile> => {
      const relativePath = written.replaceAll('\\', '/').replace(/^\.\//, '');
      const names = relativePath.split('/');
      // A colon names a drive on Windows, where the path would then leave `src` as `..` does.
      const staysInSource = names.every(
        (name) => name.trim().length > 0 && name !== '.' && name !== '..' && !name.includes(':')
      );
      // In any case: Windows and macOS open `Static/` as `static/`.
      const startsInTakenFolder = TAKEN_FOLDERS.includes(names[0].toLowerCase());
      if (!staysInSource || startsInTakenFolder || !/\.html$/i.test(relativePath)) {
        return err([
          `'${path}' must be a path relative to 'src' ending in '.html', outside ${quotedList(TAKEN_FOLDERS)}, ` +
            `for example '${example}'.`
        ]);
      }
      return ok(new HtmlFile(relativePath, path));
    });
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
