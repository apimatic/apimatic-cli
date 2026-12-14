import { err, ok } from 'neverthrow';
import { UrlPath } from '../../file/urlPath.js';
import { httpsAddress, Parsed, quotedList } from './fields.js';
import { StaticAsset } from './static-asset.js';

/** What a setting names when it takes an https address as well as a file in `src/static/`. */
export class WebAsset {
  private constructor(private readonly source: UrlPath | StaticAsset) {}

  /**
   * An address is known by its scheme, so an http one is told to be https rather than taken for a file.
   * `addressExample` is shown for an address that is not one, and `examples` for what is neither.
   */
  public static parse(
    value: unknown,
    path: string,
    addressExample: string,
    examples: readonly string[]
  ): Parsed<WebAsset> {
    if (typeof value === 'string' && hasWebScheme(value)) {
      return httpsAddress(value, path, addressExample).map((address) => new WebAsset(address));
    }
    const file = typeof value === 'string' ? StaticAsset.create(value) : undefined;
    return file === undefined
      ? err([
          `'${path}' must be an address starting with 'https://', or a path relative to 'src' inside the 'static' directory, for example ${quotedList(examples, 'or')}.`
        ])
      : ok(new WebAsset(file));
  }

  /** The file it names in the static directory; null for an address, which the build neither checks nor copies. */
  public staticFile(): StaticAsset | null {
    return this.source instanceof StaticAsset ? this.source : null;
  }

  /** What the browser loads: the file's place in the portal, or the address. */
  public address(): string {
    return this.source instanceof StaticAsset ? this.source.portalPath() : this.source.toString();
  }

  public isEqual(other: WebAsset): boolean {
    if (this.source instanceof StaticAsset) {
      return other.source instanceof StaticAsset && this.source.isEqual(other.source);
    }
    return other.source instanceof UrlPath && this.source.isEqual(other.source);
  }
}

function hasWebScheme(text: string): boolean {
  const start = text.trim().toLowerCase();
  return start.startsWith('http:') || start.startsWith('https:');
}
