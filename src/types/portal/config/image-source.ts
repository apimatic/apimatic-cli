import { err } from 'neverthrow';
import { UrlPath } from '../../file/urlPath.js';
import { httpsAddress, Parsed } from './fields.js';
import { StaticAsset } from './static-asset.js';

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
    // An address by its scheme, so an http one is told to be https rather than taken for a file.
    if (ImageSource.hasWebScheme(value)) {
      return httpsAddress(value, path, ADDRESS_EXAMPLE).map((address) => new ImageSource(value, address));
    }
    return StaticAsset.parse(value, path)
      .map((file) => new ImageSource(value, file))
      .mapErr(() => [
        `'${path}' must be an address starting with 'https://', or a path relative to 'src' inside the 'static' directory, for example '${ADDRESS_EXAMPLE}' or '${FILE_EXAMPLE}'.`
      ]);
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

  private static hasWebScheme(text: string): boolean {
    const start = text.trim().toLowerCase();
    return start.startsWith('http:') || start.startsWith('https:');
  }
}
