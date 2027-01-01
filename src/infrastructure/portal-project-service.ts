import { createRequire } from 'node:module';
import path from 'node:path';
import fsExtra from 'fs-extra';
import { err, ok, Result } from 'neverthrow';
import { DirectoryPath, posix } from '../types/file/directoryPath.js';
import { FileName } from '../types/file/fileName.js';
import { FilePath } from '../types/file/filePath.js';
import { CodeSampleCatalogs } from '../types/portal/code-samples.js';
import { CheckedFile, isSkippedWithin } from '../types/portal/content-tree.js';
import { GENERATED_DIRECTORY_NAME } from '../types/portal/generated-pages.js';
import { GENERATED_INCLUDES_DIRECTORY_NAME, PageFragment, pageFragments } from '../types/portal/page-fragments.js';
import { PortalArtifacts } from '../types/portal/portal-artifacts.js';
import { PLUGIN_DOWNLOAD, SDK_DOWNLOADS_FOLDER, sdkDownload } from '../types/portal/portal-downloads.js';
import { PortalSettings, PortalSource } from '../types/portal/portal-source.js';
import { PortalStylesheet } from '../types/portal/portal-stylesheet.js';
import { errorMessage } from '../utils/error-utils.js';
import { envInfo } from './env-info.js';
import { FileService } from './file-service.js';
import { PortalPagesService } from './portal-pages-service.js';
import { canonical } from './tmp-extensions.js';

// Copied, not linked: Tailwind rebases their `url()`s onto the project, and no relative path crosses drives.
export const COPIED_DEPENDENCIES = ['@fontsource-variable/geist', '@fontsource-variable/geist-mono'];

// Linked one by one rather than through a single link to the CLI's `node_modules`: under a
// pnpm global install, `npx` or `pnpm dlx` the package has no nested `node_modules`, and a
// single link also lets Vite write its scratch files into the CLI's own install directory.
export const LINKED_DEPENDENCIES = [
  '@fumadocs/api-docs',
  '@scalar/json-magic',
  '@tailwindcss/vite',
  '@tanstack/react-router',
  '@tanstack/react-start',
  '@tanstack/start-static-server-functions',
  '@vitejs/plugin-react',
  'fumadocs-core',
  'fumadocs-mdx',
  'fumadocs-openapi',
  'fumadocs-ui',
  'lucide-react',
  'parse5',
  'react',
  'react-dom',
  'rehype-raw',
  'remark',
  'shiki',
  'style-to-js',
  'tailwindcss',
  'tslib',
  'vite',
  'yaml'
];

export const TEMPLATE_DEPENDENCIES = [...COPIED_DEPENDENCIES, ...LINKED_DEPENDENCIES];

/** Beside `portal.config.json`; `src/lib/portal.ts` imports it. */
const IDENTITY_FILE_NAME = 'portal.identity.json';

/** In `src/styles/`, beside `app.css`, which imports it. */
const STYLESHEET_FILE_NAME = 'theme.css';

/** Beside `portal.identity.json`; the root route imports it, so it is written with nothing to show too. */
const FRAME_FILE_NAME = 'portal.frame.json';

/** Where the SDKs and the context plugin are laid out as the site serves them, inside the project. */
export const DOWNLOADS_DIRECTORY_NAME = 'downloads';

/** Where the project keeps its copy of `content/`, and an empty one where the source has none. */
export const CONTENT_COPY_DIRECTORY_NAME = 'content';

export interface PortalProjectPaths {
  projectDirectory: DirectoryPath;
  /** Vite's CLI entry point, resolved from the CLI's own dependencies. */
  viteBinary: FilePath;
  /** The source's `content/`, which the project's copy stands in for; null where the source has none. */
  contentSource: DirectoryPath | null;
  /** The source's `static/`, which the build copies into the site as it is; null where the source has none. */
  staticSource: DirectoryPath | null;
}

/** `portal.config.json`, which the template reads as `BuildPaths`; a test holds the two to one shape. */
export interface PortalBuildPaths {
  base: string;
  specs: Record<string, string>;
  specDir: string;
  codeSamples: string | null;
  contentDir: string;
  generatedDir: string;
  staticDir: string | null;
  downloadsDir: string | null;
}

/**
 * Prepares the throwaway Vite project that both `portal generate` and `portal serve` run.
 * The project points at the user's `src/` by absolute path, but for a copy of `content/`: the
 * browser bundle names the pages' directory, and a preview keeps the copy at what it last accepted.
 */
export class PortalProjectService {
  private readonly fileService = new FileService();
  private readonly pagesService = new PortalPagesService();
  private readonly require = createRequire(import.meta.url);

  /** Checks this installation can run the portal build at all, before any work is done. */
  public runtimeProblem(): string | null {
    for (const dependency of TEMPLATE_DEPENDENCIES) {
      if (this.packageDirectory(dependency) === undefined) {
        return `The portal build dependency '${dependency}' is missing from this installation. Reinstall the CLI and try again.`;
      }
    }
    return null;
  }

  public async prepare(
    projectDirectory: DirectoryPath,
    source: PortalSource,
    artifacts: PortalArtifacts
  ): Promise<Result<PortalProjectPaths, string>> {
    const template = this.templateDirectory();
    if (template === undefined) {
      return err('The bundled portal template is missing from this installation. Reinstall the CLI and try again.');
    }

    const viteDirectory = this.packageDirectory('vite');
    if (viteDirectory === undefined) {
      return err(
        "The portal build dependency 'vite' is missing from this installation. Reinstall the CLI and try again."
      );
    }

    await this.fileService.copyDirectoryContents(template, projectDirectory);
    await this.linkDependencies(projectDirectory);
    await this.copyDependencies(projectDirectory);
    await this.writeConfiguration(
      projectDirectory,
      source,
      await this.contentDirectory(projectDirectory, source),
      await this.writeCodeSamples(projectDirectory, source, artifacts.codeSampleCatalogs),
      await this.writeDownloads(projectDirectory, artifacts)
    );

    // The template reads both, so each exists even with nothing written into it.
    const generated = projectDirectory.join(GENERATED_DIRECTORY_NAME);
    const includes = projectDirectory.join(GENERATED_INCLUDES_DIRECTORY_NAME);
    await this.fileService.createDirectoryIfNotExists(generated);
    await this.fileService.createDirectoryIfNotExists(includes);

    const pages = await this.pagesService.write(generated, source.generatedPages);
    if (pages.isErr()) {
      return err(pages.error);
    }
    // Once: they change only with the artifacts, which a preview fetches when it starts.
    await this.writeFragments(includes, pageFragments(artifacts.sdkDocs));

    return ok({
      projectDirectory,
      viteBinary: new FilePath(viteDirectory.join('bin'), new FileName('vite.js')),
      contentSource: source.contentDirectory,
      staticSource: source.staticDirectory
    });
  }

  /**
   * Environment for the child process. Deliberately an allow-list: the auth key must not
   * reach the build, and any stray `VITE_*` variable would be inlined into the output.
   */
  public childEnvironment(): Record<string, string> {
    const allowed = [
      'PATH',
      'Path',
      'HOME',
      'USERPROFILE',
      'TMPDIR',
      'TEMP',
      'TMP',
      'LANG',
      'LC_ALL',
      'SYSTEMROOT',
      'SystemRoot',
      'SystemDrive'
    ];
    const environment: Record<string, string> = {};
    for (const name of allowed) {
      const value = process.env[name];
      if (value !== undefined) {
        environment[name] = value;
      }
    }

    // Large specs push the prerender pass past Node's default heap. V8 honours the last
    // occurrence of the flag, so appending unconditionally would override a limit the user
    // raised on purpose, and lower it on a machine whose default is already higher.
    const nodeOptions = process.env.NODE_OPTIONS ?? '';
    environment.NODE_OPTIONS = /--max[-_]old[-_]space[-_]size/.test(nodeOptions)
      ? nodeOptions
      : `${nodeOptions} --max-old-space-size=4096`.trim();
    return environment;
  }

  // The template places the samples on the specs as it bundles them, so the specs are read where they are.
  private async writeCodeSamples(
    projectDirectory: DirectoryPath,
    source: PortalSource,
    codeSampleCatalogs: CodeSampleCatalogs
  ): Promise<FilePath | null> {
    if (codeSampleCatalogs.isEmpty()) {
      return null;
    }
    const file = new FilePath(projectDirectory, new FileName('code-samples.json'));
    const placed = codeSampleCatalogs.placedOn(source.specs, source.specDirectory);
    await this.fileService.writeContents(file, JSON.stringify(placed.toJson()));
    return file;
  }

  private async writeFragments(directory: DirectoryPath, fragments: PageFragment[]): Promise<void> {
    for (const { folder, fileName, contents } of fragments) {
      const target = directory.join(folder);
      await this.fileService.createDirectoryIfNotExists(target);
      await this.fileService.writeContents(new FilePath(target, fileName), contents);
    }
  }

  private async writeDownloads(
    projectDirectory: DirectoryPath,
    artifacts: PortalArtifacts
  ): Promise<DirectoryPath | null> {
    if (artifacts.sdks.size === 0 && artifacts.plugin === undefined) {
      return null;
    }
    const downloads = projectDirectory.join(DOWNLOADS_DIRECTORY_NAME);
    await this.fileService.createDirectoryIfNotExists(downloads);
    for (const [language, archive] of artifacts.sdks) {
      const sdks = downloads.join(SDK_DOWNLOADS_FOLDER);
      await this.fileService.createDirectoryIfNotExists(sdks);
      await this.fileService.copy(archive, new FilePath(sdks, sdkDownload(language)));
    }
    if (artifacts.plugin !== undefined) {
      await this.fileService.copy(artifacts.plugin, new FilePath(downloads, PLUGIN_DOWNLOAD));
    }
    return downloads;
  }

  private async linkDependencies(projectDirectory: DirectoryPath): Promise<void> {
    const modules = projectDirectory.join('node_modules');
    await this.fileService.createDirectoryIfNotExists(modules);

    for (const dependency of LINKED_DEPENDENCIES) {
      const target = this.packageDirectory(dependency);
      if (target === undefined) {
        continue;
      }
      const link = modules.join(dependency);
      if (dependency.includes('/')) {
        await this.fileService.createDirectoryIfNotExists(new DirectoryPath(path.dirname(link.toString())));
      }
      // A junction is the only link type Windows grants without elevation.
      await fsExtra.symlink(target.toString(), link.toString(), process.platform === 'win32' ? 'junction' : 'dir');
    }
  }

  private async copyDependencies(projectDirectory: DirectoryPath): Promise<void> {
    for (const dependency of COPIED_DEPENDENCIES) {
      const target = this.packageDirectory(dependency);
      if (target !== undefined) {
        await this.fileService.copyDirectoryContents(target, projectDirectory.join('node_modules', dependency));
      }
    }
  }

  /** The project's copy of `content/`, which stands empty where the source has none. */
  private async contentDirectory(projectDirectory: DirectoryPath, source: PortalSource): Promise<DirectoryPath> {
    const copy = projectDirectory.join(CONTENT_COPY_DIRECTORY_NAME);
    await this.fileService.createDirectoryIfNotExists(copy);
    if (source.contentDirectory !== null) {
      // Before the build starts, which lists the pages once.
      await this.syncContent(source.contentDirectory, copy, []);
    }
    return copy;
  }

  private async writeConfiguration(
    projectDirectory: DirectoryPath,
    source: PortalSource,
    contentDirectory: DirectoryPath,
    codeSamples: FilePath | null,
    downloads: DirectoryPath | null
  ): Promise<void> {
    const specs: Record<string, string> = {};
    for (const spec of source.specs) {
      specs[spec.slug] = spec.file.toPosix();
    }

    // Everything here but `base` addresses this machine, so it stays behind `portal.server.ts`
    // and the build's own config files.
    const configuration: PortalBuildPaths = {
      base: source.config.siteAddress()?.path() ?? '/',
      specs,
      specDir: source.specDirectory.toPosix(),
      codeSamples: codeSamples === null ? null : codeSamples.toPosix(),
      contentDir: contentDirectory.toPosix(),
      generatedDir: projectDirectory.join(GENERATED_DIRECTORY_NAME).toPosix(),
      // The dev server's allow list names it, and Vite resolves a symlink before comparing.
      staticDir: source.staticDirectory === null ? null : posix(canonical(source.staticDirectory.toString())),
      downloadsDir: downloads === null ? null : downloads.toPosix()
    };

    await this.fileService.writeContents(
      new FilePath(projectDirectory, new FileName('portal.config.json')),
      JSON.stringify(configuration, null, 2)
    );

    await this.writeAppearance(projectDirectory, source);
  }

  /**
   * The dev server picks the files up and reloads the browser. Each is written only when its
   * contents change, so an edit that leaves the site as it was, such as a plugin command
   * rewriting its own block, reloads nothing; the answer says whether anything was written.
   */
  public async applyConfig(
    projectDirectory: DirectoryPath,
    settings: PortalSettings
  ): Promise<Result<boolean, string>> {
    let written = false;
    try {
      for (const [file, contents] of this.appearanceFiles(projectDirectory, settings)) {
        if (await this.fileService.replaceContentsIfChanged(file, contents)) {
          written = true;
        }
      }
    } catch (error) {
      return err(errorMessage(error));
    }
    const pages = await this.pagesService.write(
      projectDirectory.join(GENERATED_DIRECTORY_NAME),
      settings.generatedPages
    );
    return pages.map((pagesWritten) => written || pagesWritten);
  }

  /**
   * Brings the project's copy of `content/` in line: `checked` files as checked, since a later save went
   * unchecked, the rest as on disk, nothing the source lost, and only what changed, so little reloads.
   */
  public async applyContent(
    projectDirectory: DirectoryPath,
    contentDirectory: DirectoryPath,
    checked: CheckedFile[]
  ): Promise<Result<void, string>> {
    try {
      await this.syncContent(contentDirectory, projectDirectory.join(CONTENT_COPY_DIRECTORY_NAME), checked);
      return ok(undefined);
    } catch (error) {
      return err(errorMessage(error));
    }
  }

  private async syncContent(from: DirectoryPath, to: DirectoryPath, checked: CheckedFile[]): Promise<void> {
    const files = (await this.contentFiles(from)).map((file) => ({ file, target: file.rebased(from, to) }));
    const targets = new Set(files.map(({ target }) => target.toString()));
    // Deleted first, with the folders left empty: where case is ignored, a page renamed only in capitals is one file.
    for (const copied of await this.contentFiles(to)) {
      if (!targets.has(copied.toString())) {
        await this.fileService.deleteFile(copied);
        await this.fileService.removeEmptyDirectories(copied.directory(), to);
      }
    }
    const contentsByPath = new Map(checked.map(({ file, contents }) => [file.toString(), contents]));
    for (const { file, target } of files) {
      const contents = contentsByPath.get(file.toString());
      if (contents === undefined) {
        await this.fileService.copyIfChanged(file, target);
      } else {
        await this.fileService.replaceContentsIfChanged(target, contents);
      }
    }
  }

  /** Every file below `directory` that the build reads, and none when it is gone. */
  private async contentFiles(directory: DirectoryPath): Promise<FilePath[]> {
    if (!(await this.fileService.directoryExists(directory))) {
      return [];
    }
    return (await this.fileService.getDirectory(directory))
      .getAllFiles()
      .filter((file) => !isSkippedWithin(file, directory));
  }

  private async writeAppearance(projectDirectory: DirectoryPath, settings: PortalSettings): Promise<void> {
    for (const [file, contents] of this.appearanceFiles(projectDirectory, settings)) {
      await this.fileService.writeContents(file, contents);
    }
  }

  /**
   * The browser imports `portal.identity.json` whole, since a retained JSON module is not
   * tree-shaken per property, which is why it holds nothing that addresses this machine.
   */
  private appearanceFiles(projectDirectory: DirectoryPath, settings: PortalSettings): [FilePath, string][] {
    const { config, frame } = settings;
    return [
      [new FilePath(projectDirectory, new FileName(IDENTITY_FILE_NAME)), JSON.stringify(config.identity(), null, 2)],
      [
        new FilePath(projectDirectory.join('src').join('styles'), new FileName(STYLESHEET_FILE_NAME)),
        PortalStylesheet.of(config, frame.fontFaces).toString()
      ],
      [new FilePath(projectDirectory, new FileName(FRAME_FILE_NAME)), JSON.stringify(frame.html, null, 2)]
    ];
  }

  private templateDirectory(): DirectoryPath | undefined {
    const template = envInfo.packageRoot().join('portal-template');
    return this.fileService.directoryExistsSync(template) ? template : undefined;
  }

  // `require.resolve` cannot be used directly: a package whose `exports` map hides
  // `package.json` throws, so the candidate roots are walked instead.
  private packageDirectory(name: string): DirectoryPath | undefined {
    for (const candidate of this.require.resolve.paths(name) ?? []) {
      const manifest = path.join(candidate, name, 'package.json');
      // Vite refuses a Windows 8.3 short name, and resolves symlinks before comparing against its allow list.
      if (fsExtra.existsSync(manifest)) {
        return new DirectoryPath(canonical(path.dirname(manifest)));
      }
    }
    return undefined;
  }
}
