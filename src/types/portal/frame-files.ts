import { TextDecoder } from 'node:util';
import { err, ok, Result } from 'neverthrow';
import { DirectoryPath } from '../file/directoryPath.js';
import { FilePath } from '../file/filePath.js';
import { HtmlFile } from './config/html-file.js';
import { SiteAddress } from './config/site-address.js';
import {
  HtmlProblem,
  parseCustomHtml,
  parseStylesheet,
  ShownHtml,
  ShownStylesheet,
  WrittenAddress
} from './custom-html.js';
import { requestedPath, withoutStaticFolder } from './portal-addresses.js';
import { PortalConfig } from './portal-config.js';
import { HtmlFileNotice, HtmlFileProblem, HtmlFrame, NamedHtmlFile } from './portal-source.js';

export interface ReadFile {
  file: FilePath;
  contents: Result<Uint8Array, string>;
}

export interface ReadHtmlFile extends NamedHtmlFile, ReadFile {}

/** A file of `static/` that an address written in `file` loads. */
interface Load {
  file: FilePath;
  line: number;
  address: string;
  loaded: FilePath;
}

interface FramePart extends NamedHtmlFile {
  shown: Result<ShownHtml, HtmlFileProblem[]>;
  loads: Load[];
  stylesheets: FilePath[];
}

type Stylesheet = { file: FilePath } & (
  | { kind: 'unread'; reason: string }
  | { kind: 'notUtf8' }
  | { kind: 'parsed'; shown: Result<ShownStylesheet, HtmlProblem[]>; loads: Load[] }
);

const NUL = String.fromCharCode(0);

/** The header and footer files as read, with the stylesheets they link, which decide what the portal shows of them. */
export class FrameFiles {
  private constructor(
    private readonly config: PortalConfig,
    private readonly parts: FramePart[],
    private readonly stylesheets: Stylesheet[]
  ) {}

  /** The stylesheets they link from `static/`, for the caller to read and hand to `read`. */
  public static linkedStylesheets(files: ReadHtmlFile[], staticDirectory: DirectoryPath): FilePath[] {
    return distinctFiles(
      files.flatMap(({ contents }) => {
        const html = contents.isOk() ? FrameFiles.decoded(contents.value) : null;
        const { stylesheets } = html === null ? { stylesheets: [] } : parseCustomHtml(html, null);
        return stylesheets.flatMap(({ address }) => staticFileAt(address, staticDirectory) ?? []);
      })
    );
  }

  public static read(
    config: PortalConfig,
    files: ReadHtmlFile[],
    stylesheets: ReadFile[],
    staticDirectory: DirectoryPath
  ): FrameFiles {
    const site = config.siteAddress();
    const read = stylesheets.map((stylesheet) => FrameFiles.stylesheet(stylesheet, site, staticDirectory));
    return new FrameFiles(
      config,
      files.map((file) => FrameFiles.part(file, site, read, staticDirectory)),
      read
    );
  }

  /** The files of `static/` they load, the stylesheets among them, for the caller to look up as spelt on disk. */
  public loadedFiles(): FilePath[] {
    return [
      ...this.parts.flatMap(({ loads }) => loads),
      ...this.stylesheets.flatMap((stylesheet) => (stylesheet.kind === 'parsed' ? stylesheet.loads : []))
    ].map(({ loaded }) => loaded);
  }

  /** The frame, or every problem in both files and their stylesheets; `onDisk` spells each of `loadedFiles()`. */
  public shown(onDisk: (FilePath | null)[]): Result<HtmlFrame, HtmlFileProblem[]> {
    const spelt = new Map(this.loadedFiles().map((file, index) => [file.toString(), onDisk[index]]));
    // `static/` is copied to the root of the site, so a file loaded from it is there, as spelt, or nowhere.
    const notFound = (loads: Load[], settings: string[]): HtmlFileProblem[] =>
      loads.flatMap(({ file, line, address, loaded }): HtmlFileProblem[] => {
        const foundAs = spelt.get(loaded.toString()) ?? null;
        if (foundAs?.isEqual(loaded)) {
          return [];
        }
        const served = foundAs === null ? withoutStaticFolder(address) : null;
        return served === null
          ? [{ kind: 'missingFile', file, settings, line, address, missing: { file: loaded, foundAs } }]
          : [{ kind: 'staticFolderAddress', file, settings, line, address, served }];
      });
    const parts = this.parts.map((part) => {
      const missing = notFound(part.loads, part.settings);
      return part.shown
        .mapErr((problems) => inLineOrder([...problems, ...missing]))
        .andThen((html) => (missing.length === 0 ? ok({ ...part, html }) : err(missing)));
    });
    const stylesheets = this.stylesheets.map((stylesheet) => {
      const { file } = stylesheet;
      // Linked from both files, it is told once, under both settings.
      const linkedBy = this.parts.filter((part) => part.stylesheets.some((linked) => linked.isEqual(file)));
      const settings = [...new Set(linkedBy.flatMap((part) => part.settings))];
      switch (stylesheet.kind) {
        case 'unread':
          // One not there as spelt is told where it is linked.
          return spelt.get(file.toString())?.isEqual(file)
            ? err([{ kind: 'unreadableStylesheet' as const, file, settings, reason: stylesheet.reason }])
            : ok(null);
        case 'notUtf8':
          return err([{ kind: 'notUtf8' as const, file, settings }]);
        case 'parsed': {
          const missing = notFound(stylesheet.loads, settings);
          return stylesheet.shown
            .mapErr((problems) =>
              inLineOrder([...problems.map((problem): HtmlFileProblem => ({ ...problem, file, settings })), ...missing])
            )
            .andThen((shown) => (missing.length === 0 ? ok({ ...shown, file }) : err(missing)));
        }
      }
    });
    const problems = [...parts, ...stylesheets].flatMap((each): HtmlFileProblem[] => (each.isErr() ? each.error : []));
    if (problems.length > 0) {
      return err(problems);
    }
    const shownParts = parts.flatMap((part) => (part.isOk() ? [part.value] : []));
    const shownStylesheets = stylesheets.flatMap((each) => (each.isOk() && each.value !== null ? [each.value] : []));
    const brand = this.config.brandSettings();
    // A file both settings name is shown as both.
    const htmlOf = (named: HtmlFile | null): string | null =>
      shownParts.find((part) => named?.isEqual(part.named))?.html.html ?? null;
    return ok({
      html: { header: htmlOf(brand.headerFile()), footer: htmlOf(brand.footerFile()) },
      notices: [
        ...shownParts.flatMap(({ file, html }) => html.notices.map((notice): HtmlFileNotice => ({ ...notice, file }))),
        ...shownStylesheets.flatMap(({ file, notices }) =>
          notices.map((notice): HtmlFileNotice => ({ ...notice, file }))
        )
      ],
      // Each once: a font the header and footer both declare is still one font.
      fontFaces: [
        ...new Set([
          ...shownParts.flatMap(({ html }) => html.fontFaces),
          ...shownStylesheets.flatMap(({ fontFaces }) => fontFaces)
        ])
      ],
      stylesheets: this.stylesheets.map(({ file }) => file)
    });
  }

  private static part(
    { named, settings, file, contents }: ReadHtmlFile,
    site: SiteAddress | null,
    stylesheets: Stylesheet[],
    staticDirectory: DirectoryPath
  ): FramePart {
    const refused = (problem: { kind: 'unreadable'; reason: string } | { kind: 'notUtf8' | 'empty' }): FramePart => ({
      named,
      settings,
      file,
      shown: err([{ ...problem, file, settings }]),
      loads: [],
      stylesheets: []
    });
    if (contents.isErr()) {
      return refused({ kind: 'unreadable', reason: contents.error });
    }
    const html = FrameFiles.decoded(contents.value);
    // UTF-16 text without its mark is UTF-8 to a decoder, with a NUL after each letter.
    if (html === null || html.includes(NUL)) {
      return refused({ kind: 'notUtf8' });
    }
    if (html.trim() === '') {
      return refused({ kind: 'empty' });
    }
    const cssOf = (address: string): string | null => {
      const linked = staticFileAt(address, staticDirectory);
      const stylesheet = linked === null ? undefined : stylesheets.find((each) => each.file.isEqual(linked));
      return stylesheet?.kind === 'parsed' && stylesheet.shown.isOk() ? stylesheet.shown.value.css : null;
    };
    const parsed = parseCustomHtml(html, site, cssOf);
    return {
      named,
      settings,
      file,
      shown: parsed.shown.mapErr((problems) => problems.map((problem) => ({ ...problem, file, settings }))),
      loads: loadsOf(parsed.files, file, staticDirectory),
      stylesheets: distinctFiles(
        parsed.stylesheets.flatMap(({ address }) => staticFileAt(address, staticDirectory) ?? [])
      )
    };
  }

  private static stylesheet(
    { file, contents }: ReadFile,
    site: SiteAddress | null,
    staticDirectory: DirectoryPath
  ): Stylesheet {
    if (contents.isErr()) {
      return { file, kind: 'unread', reason: contents.error };
    }
    const css = FrameFiles.decoded(contents.value);
    if (css === null || css.includes(NUL)) {
      return { file, kind: 'notUtf8' };
    }
    const from = `/${file.relativeTo(staticDirectory)}`;
    const { shown, files } = parseStylesheet(css, from, site);
    return { file, kind: 'parsed', shown, loads: loadsOf(files, file, staticDirectory, from) };
  }

  /** The text of UTF-8 bytes, without the mark a Windows editor writes first; null for bytes that are not UTF-8. */
  private static decoded(bytes: Uint8Array): string | null {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  }
}

/** The file of `static/` each address loads, written in `file`, which is served at `from`. */
function loadsOf(written: WrittenAddress[], file: FilePath, staticDirectory: DirectoryPath, from = '/'): Load[] {
  return written.flatMap(({ line, address }) => {
    const loaded = staticFileAt(address, staticDirectory, from);
    return loaded === null ? [] : [{ file, line, address, loaded }];
  });
}

/** The file of `static/` an address written in the file served at `from` loads; null for one that names none. */
function staticFileAt(address: string, staticDirectory: DirectoryPath, from = '/'): FilePath | null {
  const path = requestedPath(address, from);
  return path === null ? null : FilePath.resolve(staticDirectory, `.${path}`);
}

// As the customer reads the file: a missing file is found after the rest, and is told among them by its line.
const inLineOrder = (problems: HtmlFileProblem[]): HtmlFileProblem[] =>
  [...problems].sort((left, right) => ('line' in left ? left.line : 0) - ('line' in right ? right.line : 0));

const distinctFiles = (files: FilePath[]): FilePath[] => [
  ...new Map(files.map((file) => [file.toString(), file])).values()
];
