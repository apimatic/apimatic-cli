import { err, ok, Result } from 'neverthrow';
import { Color } from './color.js';
import { allOf, LightDark, lightDark, namespace, oneOf, optional, Parsed, trueOrFalse, unknownKeys } from './fields.js';
import { HtmlFile } from './html-file.js';
import { ImageSource } from './image-source.js';
import { StaticAsset } from './static-asset.js';

export const COLOR_MODES = ['light', 'dark', 'both'] as const;

export type ColorMode = (typeof COLOR_MODES)[number];

const KNOWN = ['logo', 'favicon', 'colors', 'colorMode', 'header', 'footer', 'whiteLabel'];

const KNOWN_COLORS = ['primary'];

export class Logo {
  private constructor(private readonly images: LightDark<ImageSource>) {}

  public static parse(value: unknown, path: string): Parsed<Logo> {
    return lightDark(value, path, ImageSource.parse).map((images) => new Logo(images));
  }

  public light(): ImageSource {
    return this.images.light;
  }

  public dark(): ImageSource {
    return this.images.dark;
  }

  /** The files it names in the static directory, each once; none for an address. */
  public files(): StaticAsset[] {
    const { light, dark } = this.images;
    return (light.isEqual(dark) ? [light] : [light, dark]).flatMap((image) => image.staticFile() ?? []);
  }

  public toJSON(): string | { light: string; dark: string } {
    const { light, dark, single } = this.images;
    return single ? light.toJSON() : { light: light.toJSON(), dark: dark.toJSON() };
  }
}

export class BrandColors {
  private constructor(private readonly primary: LightDark<Color> | null) {}

  public static readonly defaults = new BrandColors(null);

  public static parse(value: unknown, path: string): Parsed<BrandColors> {
    return namespace(value, path).andThen((data) =>
      allOf(
        unknownKeys(data, KNOWN_COLORS, path),
        Result.combineWithAllErrors([
          optional(data.primary, (primary) => lightDark(primary, `${path}.primary`, BrandColors.parseColor))
        ])
      ).map(([primary]) => new BrandColors(primary))
    );
  }

  /** The primary for each mode, or null when the theme's own applies. */
  public primaryColors(): { light: Color; dark: Color } | null {
    return this.primary === null ? null : { light: this.primary.light, dark: this.primary.dark };
  }

  public toJSON(): { primary?: string | { light: string; dark: string } } {
    if (this.primary === null) {
      return {};
    }
    const { light, dark, single } = this.primary;
    return { primary: single ? light.toString() : { light: light.toString(), dark: dark.toString() } };
  }

  private static parseColor(value: unknown, path: string): Parsed<Color> {
    const color = typeof value === 'string' ? Color.create(value) : undefined;
    return color === undefined
      ? err([`'${path}' must be a colour written as ${Color.formats}, for example '#1d4ed8'.`])
      : ok(color);
  }
}

export class BrandConfig {
  private constructor(
    private readonly logo: Logo | null,
    private readonly favicon: ImageSource | null,
    private readonly colors: BrandColors,
    private readonly colorMode: ColorMode,
    private readonly header: HtmlFile | null,
    private readonly footer: HtmlFile | null,
    private readonly whiteLabel: boolean | null
  ) {}

  public static readonly defaults = new BrandConfig(null, null, BrandColors.defaults, 'both', null, null, null);

  public static parse(value: unknown, path: string): Parsed<BrandConfig> {
    return namespace(value, path).andThen((data) =>
      allOf(
        unknownKeys(data, KNOWN, path),
        Result.combineWithAllErrors([
          optional(data.logo, (logo) => Logo.parse(logo, `${path}.logo`)),
          optional(data.favicon, (favicon) => ImageSource.parse(favicon, `${path}.favicon`)),
          BrandColors.parse(data.colors, `${path}.colors`),
          optional(data.colorMode, (colorMode) => oneOf(colorMode, `${path}.colorMode`, COLOR_MODES)),
          optional(data.header, (header) => HtmlFile.parse(header, `${path}.header`)),
          optional(data.footer, (footer) => HtmlFile.parse(footer, `${path}.footer`)),
          // No default, so quickstart's block leaves it out: white labelling is not advertised.
          optional(data.whiteLabel, (whiteLabel) => trueOrFalse(whiteLabel, `${path}.whiteLabel`))
        ])
      ).map(
        ([logo, favicon, colors, colorMode, header, footer, whiteLabel]) =>
          new BrandConfig(
            logo,
            favicon,
            colors,
            colorMode ?? BrandConfig.defaults.colorMode,
            header,
            footer,
            whiteLabel
          )
      )
    );
  }

  public logoImages(): Logo | null {
    return this.logo;
  }

  public faviconImage(): ImageSource | null {
    return this.favicon ?? this.logo?.light() ?? null;
  }

  public brandColors(): BrandColors {
    return this.colors;
  }

  public mode(): ColorMode {
    return this.colorMode;
  }

  public headerFile(): HtmlFile | null {
    return this.header;
  }

  public footerFile(): HtmlFile | null {
    return this.footer;
  }

  public isWhiteLabelled(): boolean {
    return this.whiteLabel === true;
  }

  /** The header and footer files, each with the settings that name it; a file both name is listed once. */
  public htmlFiles(): { file: HtmlFile; settings: string[] }[] {
    const { header, footer } = this;
    if (header !== null && footer !== null && header.isEqual(footer)) {
      return [{ file: header, settings: [header.settingPath(), footer.settingPath()] }];
    }
    return [header, footer].flatMap((file) => (file === null ? [] : [{ file, settings: [file.settingPath()] }]));
  }

  public files(): StaticAsset[] {
    const logos = this.logo?.files() ?? [];
    const favicon = this.favicon?.staticFile() ?? null;
    return favicon === null || logos.some((logo) => logo.isEqual(favicon)) ? logos : [...logos, favicon];
  }

  public toJSON(): {
    logo?: ReturnType<Logo['toJSON']>;
    favicon?: string;
    colors: ReturnType<BrandColors['toJSON']>;
    colorMode: ColorMode;
    whiteLabel?: boolean;
  } {
    return {
      ...(this.logo === null ? {} : { logo: this.logo.toJSON() }),
      ...(this.favicon === null ? {} : { favicon: this.favicon.toJSON() }),
      colors: this.colors.toJSON(),
      colorMode: this.colorMode,
      ...(this.whiteLabel === null ? {} : { whiteLabel: this.whiteLabel })
    };
  }
}
