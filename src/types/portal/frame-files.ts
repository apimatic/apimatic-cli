import { TextDecoder } from 'node:util';
import { err, ok, Result } from 'neverthrow';
import { DirectoryPath } from '../file/directoryPath.js';
import { FilePath } from '../file/filePath.js';
import { HtmlFile } from './config/html-file.js';
import { parseCustomHtml, ShownHtml } from './custom-html.js';
import { requestedPath, withoutStaticFolder } from './portal-addresses.js';
import { PortalConfig } from './portal-config.js';
import { HtmlFileProblem, HtmlFrame, NamedHtmlFile } from './portal-source.js';

export interface ReadHtmlFile extends NamedHtmlFile {
  contents: Result<Uint8Array, string>;
}

interface FramePart extends NamedHtmlFile {
  shown: Result<ShownHtml, HtmlFileProblem[]>;
  loads: { line: number; address: string; file: FilePath }[];
}

const NUL = String.fromCharCode(0);

/** The header and footer files as read, which decide what the portal shows of them. */
export class FrameFiles {
  private constructor(private readonly config: PortalConfig, private readonly parts: FramePart[]) {}

  public static read(config: PortalConfig, files: ReadHtmlFile[], staticDirectory: DirectoryPath): FrameFiles {
    return new FrameFiles(
      config,
      files.map((file) => FrameFiles.part(file, config, staticDirectory))
    );
  }

  /** The files of `static/` they load, for the caller to look up as spelt on disk. */
  public loadedFiles(): FilePath[] {
    return this.parts.flatMap(({ loads }) => loads.map(({ file }) => file));
  }

  /** The frame, or every problem in both files; `onDisk` is how disk spells each of `loadedFiles()`, in order. */
  public shown(onDisk: (FilePath | null)[]): Result<HtmlFrame, HtmlFileProblem[]> {
    const spelt = new Map(this.loadedFiles().map((file, index) => [file.toString(), onDisk[index]]));
    const accepted = this.parts.map(({ named, file, settings, shown, loads }) => {
      // `static/` is copied to the root of the site, so a file a part loads is there, as spelt, or nowhere.
      const missing = loads.flatMap(({ line, address, file: loaded }): HtmlFileProblem[] => {
        const foundAs = spelt.get(loaded.toString()) ?? null;
        if (foundAs?.isEqual(loaded)) {
          return [];
        }
        const served = foundAs === null ? withoutStaticFolder(address) : null;
        return served === null
          ? [{ kind: 'missingFile', file, settings, line, address, missing: { file: loaded, foundAs } }]
          : [{ kind: 'staticFolderAddress', file, settings, line, address, served }];
      });
      return shown
        .mapErr((problems) => [...problems, ...missing])
        .andThen(
          (html): Result<{ named: HtmlFile; file: FilePath; html: ShownHtml }, HtmlFileProblem[]> =>
            missing.length === 0 ? ok({ named, file, html }) : err(missing)
        );
    });
    const brand = this.config.brandSettings();
    return Result.combineWithAllErrors(accepted)
      .map((parts): HtmlFrame => {
        // A file both settings name is shown as both.
        const htmlOf = (named: HtmlFile | null): string | null =>
          parts.find((part) => named?.isEqual(part.named))?.html.html ?? null;
        return {
          html: { header: htmlOf(brand.headerFile()), footer: htmlOf(brand.footerFile()) },
          notices: parts.flatMap(({ file, html }) => html.notices.map((notice) => ({ ...notice, file }))),
          // Each once: a font the header and footer both declare is still one font.
          fontFaces: [...new Set(parts.flatMap(({ html }) => html.fontFaces))]
        };
      })
      .mapErr((problems) => problems.flat());
  }

  private static part(
    { named, settings, file, contents }: ReadHtmlFile,
    config: PortalConfig,
    staticDirectory: DirectoryPath
  ): FramePart {
    const refused = (problem: { kind: 'unreadable'; reason: string } | { kind: 'notUtf8' | 'empty' }): FramePart => ({
      named,
      settings,
      file,
      shown: err([{ ...problem, file, settings }]),
      loads: []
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
    const { shown, files } = parseCustomHtml(html, config.siteAddress());
    return {
      named,
      settings,
      file,
      shown: shown.mapErr((problems) => problems.map((problem) => ({ ...problem, file, settings }))),
      loads: files.flatMap(({ line, address }) => {
        const path = requestedPath(address);
        return path === null ? [] : [{ line, address, file: FilePath.resolve(staticDirectory, `.${path}`) }];
      })
    };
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
