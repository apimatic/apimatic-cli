import { err, ok } from 'neverthrow';
import { DirectoryPath } from '../../file/directoryPath.js';
import { FilePath } from '../../file/filePath.js';
import { isPlainName, Parsed, sourcePathNames } from './fields.js';

const STATIC_PREFIX = 'static/';

/** A file the block names inside `src/static/`, which the build copies to the root of the site. */
export class StaticAsset {
  private constructor(private readonly relativePath: string) {}

  public static parse(value: unknown, path: string): Parsed<StaticAsset> {
    if (typeof value !== 'string' || value.trim().length === 0) {
      return err([`'${path}' must be a non-empty string.`]);
    }
    const normalized = sourcePathNames(value.trim()).join('/');
    if (!StaticAsset.isInsideStatic(normalized)) {
      return err([
        `'${path}' must be a path relative to 'src' inside the 'static' directory, for example '${STATIC_PREFIX}images/logo.png'.`
      ]);
    }
    return ok(new StaticAsset(normalized));
  }

  public resolveIn(sourceDirectory: DirectoryPath): FilePath {
    return FilePath.resolve(sourceDirectory, this.relativePath);
  }

  /**
   * The `static/` prefix is the portal's root. Each name is escaped, since a `#`, `?` or `%` in it
   * would otherwise end or alter the path.
   */
  public portalPath(): string {
    return `/${this.relativePath.slice(STATIC_PREFIX.length).split('/').map(encodeURIComponent).join('/')}`;
  }

  public isEqual(other: StaticAsset): boolean {
    return this.relativePath === other.relativePath;
  }

  // Every name after `static` must be there: `static//logo.png` finds the file on disk, and is
  // then served as `//logo.png`, which a browser fetches from a host called `logo.png`.
  private static isInsideStatic(normalized: string): boolean {
    const [first, ...names] = normalized.split('/');
    return `${first}/` === STATIC_PREFIX && names.length > 0 && names.every(isPlainName);
  }
}
