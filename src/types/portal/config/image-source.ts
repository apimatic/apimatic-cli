import { err, ok } from 'neverthrow';
import { UrlPath } from '../../file/urlPath.js';
import { Parsed } from './fields.js';
import { httpsAddressOrStaticAsset, StaticAsset } from './static-asset.js';

const ADDRESS_EXAMPLE = 'https://cdn.example.com/logo.png';

const FILE_EXAMPLE = 'static/images/logo.png';

/** The image types a browser takes for an icon, by extension, for the `type` its link carries. */
const IMAGE_TYPES: Record<string, string> = {
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif'
};

/** An image the block names for the logo or the favicon: an https address, or a file in `src/static/`. */
export class ImageSource {
  private constructor(
    /** As written, so the block serialises back to what the user typed. */
    private readonly written: string,
    private readonly source: UrlPath | StaticAsset
  ) {}

  public static parse(value: unknown, path: string): Parsed<ImageSource> {
    if (typeof value !== 'string' || value.trim().length === 0) {
      return err([`'${path}' must be a non-empty string.`]);
    }
    return httpsAddressOrStaticAsset(value, path, ADDRESS_EXAMPLE, [ADDRESS_EXAMPLE, FILE_EXAMPLE]).andThen((source) =>
      source instanceof UrlPath && ImageSource.namesUserInfo(value)
        ? err([
            `'${path}' must not hold a user name or password, which every page would show to its readers: use a public address, for example '${ADDRESS_EXAMPLE}'.`
          ])
        : ok(new ImageSource(value, source))
    );
  }

  /** The file it names in the static directory; null for an address, which the build neither checks nor copies. */
  public staticFile(): StaticAsset | null {
    return this.source instanceof StaticAsset ? this.source : null;
  }

  /** What the browser loads: the file's place in the portal, or the address. */
  public address(): string {
    return this.source instanceof StaticAsset ? this.source.portalPath() : this.source.toString();
  }

  /** By the extension of what the browser loads, so an address is typed past its query and fragment. */
  public imageType(): string | null {
    const path =
      this.source instanceof StaticAsset ? this.source.portalPath() : new URL(this.source.toString()).pathname;
    const name = path.slice(path.lastIndexOf('/') + 1);
    const dot = name.lastIndexOf('.');
    return dot <= 0 ? null : IMAGE_TYPES[name.slice(dot).toLowerCase()] ?? null;
  }

  public isEqual(other: ImageSource): boolean {
    if (this.source instanceof StaticAsset) {
      return other.source instanceof StaticAsset && this.source.isEqual(other.source);
    }
    return other.source instanceof UrlPath && this.source.isEqual(other.source);
  }

  public toJSON(): string {
    return this.written;
  }

  // Before the host, as in `https://user:password@cdn.example.com`. Read from the text as written, as the schema reads
  // it: the address parser drops an empty one, so `https://@cdn.example.com` would pass it and fail the schema.
  private static namesUserInfo(address: string): boolean {
    const afterScheme = address.slice(address.indexOf('//') + '//'.length);
    const ends = ['/', '?', '#'].map((mark) => afterScheme.indexOf(mark)).filter((at) => at !== -1);
    return (ends.length === 0 ? afterScheme : afterScheme.slice(0, Math.min(...ends))).includes('@');
  }
}
