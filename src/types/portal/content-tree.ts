import { getSlugs } from 'fumadocs-core/source/plugins/slugs';
import { err, ok, Result } from 'neverthrow';
import { Directory, DirectoryItem } from '../file/directory.js';
import { DirectoryPath } from '../file/directoryPath.js';
import { FileName } from '../file/fileName.js';
import { FilePath } from '../file/filePath.js';
import { ContentNotices } from './content-notices.js';
import { GENERATED_SECTIONS, GeneratedPages } from './generated-pages.js';
import { BodyFiles, PageInclude, ParsedPage, ParsedSnippet, PortalFailure } from './page.js';
import {
  API_REFERENCE_NAME,
  GROUP_FOLDER,
  INDEX_NAME,
  isSameTabEntry,
  isSnippet,
  NAVIGATION_FILE_NAME,
  NavigationContext,
  NavigationSettings,
  PortalNavigation,
  TabEntry
} from './portal-navigation.js';
import {
  ContentProblem,
  MissingLoadedFile,
  PagePercentImage,
  PortalSpec,
  PortalUse,
  ReservedAddress,
  ReservedAddressPage,
  SharedAddress,
  UnbuildableName
} from './portal-source.js';
import { PortalTab, sharedTabNames, TabOwner, untitledTabName } from './portal-tabs.js';
import { shared } from './shared.js';

const NAVIGATION_FILE = new FileName(NAVIGATION_FILE_NAME);

/**
 * The page the API playground's OAuth authorization returns through, which the template serves
 * from a route of its own (`portal-template/src/lib/oauth-callback.ts`). That route wins over a
 * content page at the address, so such a page would build and never be shown.
 */
export const OAUTH_CALLBACK_ADDRESS = '/oauth/callback';

export const OAUTH_CALLBACK: ReservedAddress = {
  address: OAUTH_CALLBACK_ADDRESS,
  description: "the API playground's OAuth authorization"
};

/** Extensions the docs collection compiles, and so the ones an entry can address. */
const PAGE_EXTENSIONS = ['.md', '.mdx'];

/** The build cuts the path of an import at `#` or `?` and takes `\` for `/`; the preview's server refuses one with `%`. */
const LOST_IN_IMPORTS = ['#', '?', '\\', '%'];

// Only a Node.js that encodes it fails: the router then redirects the address to itself.
const FAILS_ON_CARET = new URL('http://localhost/^').pathname !== '/^';

/** A file that a text takes in with an `<include>` or an `import`. */
const TAKEN_FILE = /(?:<include\b[^>]*>|\bfrom\s+["'])([^<"'#]+)/g;

/** Without regard to case, which not every file system tells apart. */
const comparable = (file: FilePath): string => file.toString().toLowerCase();

/** Passed over by Vite's `import.meta.glob`, which the build reads the content through. */
export const isSkippedByGlob = (name: string) => name.startsWith('.') || name === 'node_modules';

/** The slugs the content source gives a page, and the address they make: a `(group)` folder adds none. */
const servedAt = (segments: string[]): { slugs: string[]; address: string } => {
  const slugs = getSlugs(segments.join('/'));
  return { slugs, address: `/${slugs.join('/')}` };
};

/** Whether the glob passes over `file` below `root`, which it does for a path with any such segment. */
export const isSkippedWithin = (file: FilePath, root: DirectoryPath): boolean =>
  file.relativeTo(root).split('/').some(isSkippedByGlob);

/** A file of the tree with what it holds, or undefined when it could not be read. */
export interface ContentFile {
  file: FilePath;
  contents: string | undefined;
}

/** A file of the tree as read and parsed; `parsed` is undefined exactly where `contents` is. */
export interface ParsedFile<T> extends ContentFile {
  parsed: T | undefined;
}

export type ReadPage = ParsedFile<ParsedPage>;

export interface ReadSnippet extends ParsedFile<ParsedSnippet> {
  /** Whether a page includes the whole of it, itself or through another snippet. */
  isIncluded: boolean;
}

/** What `check` is handed, since the tree reads nothing: its files as read, and the images looked for on disk and not found. */
export interface ContentRead {
  pages: ReadPage[];
  snippets: ReadSnippet[];
  navigationFiles: ContentFile[];
  missingImages: MissingLoadedFile[];
}

/** A page, snippet or `nav.json`, as the checks read it. */
export interface CheckedFile {
  file: FilePath;
  contents: string;
}

/** A tree a build would accept: what the user should hear of it, and its files as read. */
export interface AcceptedContent {
  notices: ContentNotices;
  files: CheckedFile[];
}

/** A file in the content tree, with its path from the content directory split into segments. */
interface ContentPath {
  file: FilePath;
  segments: string[];
}

/** A page whose front matter the build accepts, with the title it names the page by. */
interface TitledPage {
  file: FilePath;
  title: string;
}

/** A `nav.json` the walk found valid, with what it says. */
interface CheckedNavigation {
  file: FilePath;
  settings: NavigationSettings;
}

/** What the walk found in one directory and everything beneath it. */
interface DirectoryScan {
  /** Whether a page sits anywhere beneath it, which is what makes it a folder in the sidebar. */
  holdsPage: boolean;
  /** Whether a page beneath it is served at its own address: its index page, or a `(group)`'s. */
  servesOwnAddress: boolean;
  navigation: CheckedNavigation | undefined;
  indexPage: FilePath | undefined;
  /** Its subfolders that are folders in the sidebar, by name, and at the content root its `api`. */
  subfolders: Map<string, { directory: DirectoryPath; scan: DirectoryScan }>;
  errors: string[];
}

/** What one walk of the tree found: every `nav.json` checked, and any in a case the build ignores. */
interface NavigationScan {
  root: DirectoryScan;
  ignoredFiles: FilePath[];
}

/**
 * The `content/` directory of a portal source, held to the rules the build reads it by. It reads
 * nothing itself: `pages` and `navigationFiles` name what `check` needs to be handed.
 */
export class ContentTree {
  private readonly allFiles: ContentPath[];
  private readonly contentPages: ContentPath[];
  private readonly snippetFiles: FilePath[];
  private readonly navigationPaths: ContentPath[];

  constructor(
    private readonly tree: Directory,
    /** What each file is named relative to, in the messages. */
    private readonly sourceDirectory: DirectoryPath
  ) {
    this.allFiles = tree
      .getAllFiles()
      .map((file): ContentPath => ({ file, segments: file.relativeTo(tree.directoryPath).split('/') }));
    const files = this.allFiles.filter(({ segments }) => !segments.some(isSkippedByGlob));
    const read = files.filter(({ segments }) => !segments.some(isSnippet));
    this.contentPages = read.filter(({ file }) => pageName(file.name()) !== undefined);
    this.navigationPaths = read.filter(({ file }) => file.name().isEqual(NAVIGATION_FILE));
    this.snippetFiles = files
      .filter(({ file, segments }) => segments.some(isSnippet) && pageName(file.name()) !== undefined)
      .map(({ file }) => file);
  }

  /** The pages the build compiles. */
  public pages(): FilePath[] {
    return this.contentPages.map(({ file }) => file);
  }

  /** The Markdown a page can include and that is no page itself. */
  public snippets(): FilePath[] {
    return this.snippetFiles;
  }

  /** The `nav.json` files the build reads, which its glob matches by code point. */
  public navigationFiles(): FilePath[] {
    return this.navigationPaths.map(({ file }) => file);
  }

  /** `snippets` with whether each is included whole, by one of `pages` or by a snippet that is. */
  public static withInclusion(
    pages: ReadPage[],
    snippets: Omit<ReadSnippet, 'isIncluded'>[],
    sourceDirectory: DirectoryPath
  ): ReadSnippet[] {
    const byPath = new Map(snippets.map((snippet) => [snippet.file.toString(), snippet]));
    const included = new Set<string>();
    const follow = (file: FilePath, includes: PageInclude[]) => {
      for (const include of includes.filter(({ isCode }) => !isCode)) {
        const target = ContentTree.includedFile(include, file, sourceDirectory).toString();
        const snippet = byPath.get(target);
        if (snippet !== undefined && !included.has(target)) {
          included.add(target);
          follow(snippet.file, snippet.parsed?.body.map(({ includes }) => includes).unwrapOr([]) ?? []);
        }
      }
    };
    pages.forEach(({ file, parsed }) => follow(file, parsed?.includes ?? []));
    return snippets.map((snippet) => ({ ...snippet, isIncluded: included.has(snippet.file.toString()) }));
  }

  /** The file an `<include>` in `file` names, a `#` in its path taken as part of the name. */
  private static includedFile({ path, from }: PageInclude, file: FilePath, sourceDirectory: DirectoryPath): FilePath {
    return FilePath.resolve(from === 'file' ? file.directory() : sourceDirectory, path);
  }

  /** Whether the build would read `file` as part of `content/`: below it, and not passed over. */
  public holds(file: FilePath): boolean {
    return this.tree.directoryPath.contains(file.directory()) && !isSkippedWithin(file, this.tree.directoryPath);
  }

  /** Every problem a build would refuse the tree for, or what it would warn of, from what it is handed. */
  public check(
    read: ContentRead,
    specs: PortalSpec[],
    generatedPages: GeneratedPages,
    use: PortalUse
  ): Result<ContentNotices, ContentProblem[]> {
    const addressProblems = ContentTree.addressProblems(this.contentPages);

    // The build fails as a whole over one page whose front matter it refuses, or one image it cannot import.
    const { titled, errors: frontMatterErrors } = this.titledPages(read.pages);
    const snippetErrors = ContentTree.snippetErrors(read.snippets, this.sourceDirectory);
    const problems: ContentProblem[] = [];
    const names = ContentTree.unbuildableNames(
      this.tree.directoryPath,
      this.contentPages,
      this.navigationPaths,
      ContentTree.includedByHash(read, this.allFiles, this.sourceDirectory)
    );
    const isRefused = ({ failsIn }: { failsIn: PortalFailure }) => failsIn === 'build' || failsIn === use;
    const refusedNames = names.filter(isRefused);
    if (refusedNames.length > 0) {
      problems.push({ kind: 'unbuildableNames', names: refusedNames });
    }
    if (frontMatterErrors.length > 0) {
      problems.push({ kind: 'invalidFrontMatter', errors: frontMatterErrors });
    }
    if (snippetErrors.length > 0) {
      problems.push({ kind: 'invalidSnippets', errors: snippetErrors });
    }
    const percentImages = ContentTree.percentImages(read);
    const refusedImages = percentImages.filter(isRefused);
    if (refusedImages.length > 0) {
      problems.push({ kind: 'percentImages', images: refusedImages });
    }
    if (read.missingImages.length > 0) {
      problems.push({ kind: 'missingImages', images: read.missingImages });
    }

    // The walk takes each page to be served where it sits, so it would misjudge an entry naming one of these.
    if (addressProblems.length > 0) {
      return err([...addressProblems, ...problems]);
    }

    // Validated here rather than in the template: Fumadocs drops an entry it cannot resolve
    // without a word, so a typo would otherwise reach the user as a quietly wrong sidebar.
    const navigation = this.navigation(read.navigationFiles, specs);
    if (navigation.root.errors.length > 0) {
      problems.push({ kind: 'invalidNavigation', errors: navigation.root.errors });
    }
    if (problems.length > 0) {
      return err(problems);
    }

    const tabs = ContentTree.tabs(navigation.root, titled, generatedPages);
    const rootNavigation = navigation.root.navigation;
    const unplaced = ContentTree.unplaced(rootNavigation?.settings, generatedPages);
    return ok({
      hiddenPages: ContentTree.hiddenPages(this.contentPages, specs),
      unpublishedPages: ContentTree.unpublishedPages(read, this.sourceDirectory),
      unreadIncludes: read.pages.flatMap(({ file, parsed }) =>
        parsed?.unreadInclude === undefined ? [] : [{ file, line: parsed.unreadInclude }]
      ),
      ignoredNavigationFiles: navigation.ignoredFiles,
      sharedTabNames: sharedTabNames(tabs),
      // Said once rather than silently; `"tabs": []` says the same on purpose.
      noTabsListed:
        rootNavigation?.settings.tabs === undefined && unplaced.length > 0
          ? { file: rootNavigation?.file, unplaced }
          : undefined,
      // Home's name shows only in a tab bar, and one tab draws none.
      unseenHomeTitle:
        rootNavigation?.settings.title !== undefined && tabs.length === 1 ? rootNavigation.file : undefined,
      failingNames: names,
      failingImages: percentImages
    });
  }

  /** What the pages take in, and the snippets they include whole. */
  private static bodies({ pages, snippets }: ContentRead): { file: FilePath; body: BodyFiles }[] {
    return [
      ...pages.flatMap(({ file, parsed }) => (parsed === undefined ? [] : [{ file, body: parsed }])),
      ...snippets.flatMap(({ file, parsed, isIncluded }) =>
        isIncluded && parsed?.body.isOk() ? [{ file, body: parsed.body.value }] : []
      )
    ];
  }

  /** Each image with a `%`, but for one not found: `%40` stays an escape in a path, and its file has an `@`. */
  private static percentImages(read: ContentRead): PagePercentImage[] {
    const isMissing = ({ file, line, address }: PagePercentImage) =>
      read.missingImages.some((image) => image.file.isEqual(file) && image.line === line && image.address === address);
    return ContentTree.bodies(read)
      .flatMap(({ file, body }) => body.percentImages.map((image) => ({ ...image, file })))
      .map((image) => (image.isInPath && isMissing(image) ? { ...image, isInPath: false } : image))
      .filter(({ isInPath, failsIn }) => isInPath || failsIn === 'build');
  }

  /** Each file and folder to rename, judged by the names as written, since an address encodes them. */
  private static unbuildableNames(
    directory: DirectoryPath,
    pages: ContentPath[],
    navigationFiles: ContentPath[],
    includedByHash: ContentPath[]
  ): UnbuildableName[] {
    const faulty = (
      files: ContentPath[],
      isShown: boolean,
      charactersIn: (segments: string[], depth: number) => string[]
    ): UnbuildableName[] =>
      files.flatMap(({ file, segments }) =>
        segments.flatMap((name, depth) => {
          const characters = charactersIn(segments, depth);
          if (characters.length === 0) return [];
          const isFile = depth === segments.length - 1;
          const path = isFile ? file : directory.join(...segments.slice(0, depth + 1));
          const isInAddress = isShown && !GROUP_FOLDER.test(name);
          return [{ path, characters, isShown, failsIn: failureOf(characters, isInAddress) }];
        })
      );
    const inPages = faulty(pages, true, (segments, depth) => [
      ...lostIn(segments[depth]),
      ...unfetchableIn(segments, depth)
    ]);
    const inOthers = [
      ...faulty(navigationFiles, false, (segments, depth) => lostIn(segments[depth])),
      ...faulty(includedByHash, false, (segments, depth) => (segments[depth].includes('#') ? ['#'] : []))
    ];

    // Every file in a folder names it. The first is kept, as a page's path is judged by all that the others' are.
    const names = new Map<string, UnbuildableName>();
    for (const name of [...inPages, ...inOthers]) {
      if (!names.has(name.path.toString())) names.set(name.path.toString(), name);
    }
    return [...names.values()];
  }

  /** The files that an `<include>` names in full with a `#` in the path, which it takes for the start of a section. */
  private static includedByHash(
    read: ContentRead,
    files: ContentPath[],
    sourceDirectory: DirectoryPath
  ): ContentPath[] {
    const named = ContentTree.bodies(read).flatMap(({ file, body }) =>
      body.includes
        .filter(({ path }) => path.includes('#'))
        .map((include) => comparable(ContentTree.includedFile(include, file, sourceDirectory)))
    );
    const included = new Set(named);
    return included.size === 0 ? [] : files.filter(({ file }) => included.has(comparable(file)));
  }

  /** What keeps the snippets that pages include from being included, or any from being copied for the build. */
  private static snippetErrors(snippets: ReadSnippet[], sourceDirectory: DirectoryPath): string[] {
    return snippets.flatMap(({ file, parsed, isIncluded }) => {
      if (parsed === undefined) {
        return [`${file.relativeTo(sourceDirectory)} could not be read.`];
      }
      return isIncluded && parsed.body.isErr() ? [parsed.body.error] : [];
    });
  }

  /** Snippets with a title that no file takes in, by what is written, as a page being edited may not parse. */
  private static unpublishedPages({ pages, snippets }: ContentRead, sourceDirectory: DirectoryPath): FilePath[] {
    const taken = new Set(
      [...pages, ...snippets].flatMap(({ file, contents = '' }) =>
        [...contents.matchAll(TAKEN_FILE)].flatMap(([, path]) =>
          // With `cwd` the path starts from the source directory.
          [file.directory(), sourceDirectory].map((from) => comparable(FilePath.resolve(from, path.trim())))
        )
      )
    );
    return snippets
      .filter(({ file, parsed }) => parsed?.hasTitle && !taken.has(comparable(file)))
      .map(({ file }) => file);
  }

  /** Every page the build accepts with its title, and what it would refuse in the front matter of the rest. */
  private titledPages(pages: ReadPage[]): { titled: TitledPage[]; errors: string[] } {
    const read = pages.map(({ file, parsed }) => {
      const frontMatter = parsed?.frontMatter ?? err([`${file.relativeTo(this.sourceDirectory)} could not be read.`]);
      return frontMatter.map(({ title }): TitledPage => ({ file, title }));
    });
    return {
      titled: read.flatMap((page) => (page.isOk() ? [page.value] : [])),
      errors: read.flatMap((page) => (page.isErr() ? page.error : []))
    };
  }

  /**
   * Every `nav.json` in the tree, validated against the directory it orders, plus any `nav.json`
   * in a case the build does not match. One walk, because both come from the same tree, and a
   * directory has to be seen before its file can be checked against it.
   */
  private navigation(navigationFiles: ContentFile[], specs: PortalSpec[]): NavigationScan {
    const walk = new NavigationWalk(navigationFiles, specs, this.sourceDirectory);
    return { root: walk.visit(this.tree, true, false), ignoredFiles: walk.ignoredFiles };
  }

  /** The sections and the API reference the root `pages` does not place, which sit in Home with nothing naming them. */
  private static unplaced(settings: NavigationSettings | undefined, generatedPages: GeneratedPages): TabEntry[] {
    const nodes: TabEntry[] = [
      ...generatedPages.sections().map((section): TabEntry => ({ kind: 'generated', section })),
      { kind: 'apiReference' }
    ];
    return nodes.filter((node) => !(settings?.placedInHome ?? []).some((placed) => isSameTabEntry(placed, node)));
  }

  /**
   * Every tab, named as the template names it, in the order the tab bar shows them: Home, then
   * what the root `nav.json`'s `tabs` names. Nothing else is a tab, so nothing else is compared.
   */
  private static tabs(root: DirectoryScan, pages: TitledPage[], generatedPages: GeneratedPages): PortalTab[] {
    const named = (owner: TabOwner, scan: DirectoryScan | undefined): PortalTab =>
      ContentTree.namedTab(owner, scan?.navigation, scan?.indexPage, pages);

    // The home page is the content root's index page, which names no tab.
    const home = ContentTree.namedTab({ kind: 'home' }, root.navigation, undefined, pages);
    const listed = (root.navigation?.settings.tabs ?? []).flatMap((tab): PortalTab[] => {
      switch (tab.kind) {
        case 'apiReference':
          return [named({ kind: 'apiReference' }, root.subfolders.get(API_REFERENCE_NAME)?.scan)];
        case 'generated':
          // A token for a section that is not generated names no tab, as it resolves to no node.
          return generatedPages.sections().includes(tab.section)
            ? [named({ kind: 'generated', section: tab.section }, undefined)]
            : [];
        case 'folder': {
          const subfolder = root.subfolders.get(tab.name);
          return subfolder === undefined
            ? []
            : [named({ kind: 'folder', directory: subfolder.directory }, subfolder.scan)];
        }
      }
    });
    return [home, ...listed];
  }

  /** A tab by the name the template gives it: its `nav.json` title, else its index page's. */
  private static namedTab(
    owner: TabOwner,
    navigation: CheckedNavigation | undefined,
    indexPage: FilePath | undefined,
    pages: TitledPage[]
  ): PortalTab {
    if (navigation?.settings.title !== undefined) {
      return { owner, name: navigation.settings.title, namedBy: navigation.file };
    }
    const index = indexPage === undefined ? undefined : pages.find((page) => page.file.isEqual(indexPage));
    if (index !== undefined) {
      return { owner, name: index.title, namedBy: index.file };
    }
    return { owner, name: untitledTabName(owner), namedBy: null };
  }

  /**
   * Pages the build cannot serve where they are, each refused for one reason: a page with no
   * address is not judged by one, and one at an address kept for the generated pages is not
   * said to share it as well.
   */
  private static addressProblems(pages: ContentPath[]): ContentProblem[] {
    const problems: ContentProblem[] = [];

    // Fumadocs throws on one: a `(group)` name is left out of every address, so it has none.
    const groupNamed = pages.filter(({ file }) => GROUP_FOLDER.test(pageName(file.name()) ?? ''));
    if (groupNamed.length > 0) {
      problems.push({ kind: 'groupNamedPages', pages: groupNamed.map(({ file }) => file) });
    }
    const addressed = pages.filter((page) => !groupNamed.includes(page));

    // In the build, the user's page and the generated one would compete for the address.
    const reserved = ContentTree.reservedAddressPages(addressed);
    if (reserved.length > 0) {
      problems.push({ kind: 'reservedAddresses', pages: reserved });
    }

    // The build fails on two pages at one address, or moves an index page to `<folder>/index`.
    const sharing = ContentTree.sharedAddresses(
      addressed.filter(({ file }) => !reserved.some((page) => page.file.isEqual(file)))
    );
    if (sharing.length > 0) {
      problems.push({ kind: 'sharedAddresses', addresses: sharing });
    }
    return problems;
  }

  /**
   * Pages served at a generated section's address or below it, whether or not `apimatic.json`
   * calls for the section, and at the OAuth callback's. Judged by the address, as the content
   * source computes it, rather than by the directories as written: a page in a `(group)` folder
   * is served as if the folder were not there, and a folder's index page at the folder's own address.
   */
  private static reservedAddressPages(pages: ContentPath[]): ReservedAddressPage[] {
    return pages.flatMap(({ file, segments }) => {
      const { slugs, address } = servedAt(segments);
      if (address === OAUTH_CALLBACK.address) return [{ file, address, keptFor: OAUTH_CALLBACK }];
      const section = GENERATED_SECTIONS.find((candidate) => candidate.folder === slugs[0]);
      return section === undefined
        ? []
        : [{ file, address, keptFor: { address: `/${section.folder}`, description: section.description } }];
    });
  }

  /** Addresses more than one page would be served at, each with its pages in the order walked. */
  private static sharedAddresses(pages: ContentPath[]): SharedAddress[] {
    return shared(pages.map(({ file, segments }) => ({ key: servedAt(segments).address, file })));
  }

  /**
   * Pages inside a specification's section, below `content/api/<slug>/`. The section and each
   * tag folder come with generated metadata that lists only the reference pages, and metadata
   * hides whatever it does not name, so these pages never reach the sidebar. Reported rather
   * than refused: the build still succeeds, and the fix is to move the page.
   *
   * Judged by the directories as written, not by the address: the page tree is keyed on the
   * path, so `content/API/<slug>/` or a `(group)` folder on the way is a different folder that
   * no metadata hides. An `index` page is a folder's own link rather than one of its pages, so
   * the section's is shown, and so is one in a folder directly below it: that is where the tag
   * folders sit, and the CLI cannot tell a tag folder from one the user made without reading
   * the specification's tags, so it stays quiet rather than warn about a page that is shown.
   */
  private static hiddenPages(pages: ContentPath[], specs: PortalSpec[]): FilePath[] {
    const slugs = new Set(specs.map((spec) => spec.slug));
    return pages
      .filter(({ segments }) => {
        const [first, second, ...rest] = segments;
        const last = rest.at(-1);
        if (first !== API_REFERENCE_NAME || !slugs.has(second) || last === undefined) {
          return false;
        }
        const isFolderIndex = rest.length <= 2 && pageName(new FileName(last)) === INDEX_NAME;
        return !isFolderIndex;
      })
      .map(({ file }) => file);
  }
}

/**
 * The name an entry addresses a page by, which is its file's without the extension, or undefined
 * when the file is not a page. By code point, like the docs glob: `Guide.MD` is no page to either.
 */
function pageName(fileName: FileName): string | undefined {
  return PAGE_EXTENSIONS.some((extension) => fileName.hasExactExtension(extension))
    ? `${fileName.withoutExtension()}`
    : undefined;
}

/** The router redirects `^` to itself and reads `$id` as a parameter, but not from a lone `$` first in an address on. */
function unfetchableIn(segments: string[], depth: number): string[] {
  const name = segments[depth];
  if (GROUP_FOLDER.test(name)) {
    return [];
  }
  const [first, ...below] = segments.filter((segment) => !GROUP_FOLDER.test(segment));
  const startsAlone = first === '$' || (below.length === 0 && pageName(new FileName(first)) === '$');
  return [...(name.includes('^') ? ['^'] : []), ...(name.startsWith('$') && !startsAlone ? ['$'] : [])];
}

/** A `%` outside an address fails only the preview, and a `^` only where Node.js encodes it. */
function failureOf(characters: string[], isInAddress: boolean): PortalFailure {
  if (!isInAddress && characters.every((character) => character === '%')) {
    return 'preview';
  }
  return !FAILS_ON_CARET && characters.every((character) => character === '^') ? 'newerNode' : 'build';
}

const lostIn = (name: string): string[] => LOST_IN_IMPORTS.filter((character) => name.includes(character));

const itemName = (item: DirectoryItem): string =>
  item instanceof Directory ? item.directoryPath.leafName() : item.fileName.toString();

/** A directory's entries as the walk reads them, in the order the directory lists them. */
interface DirectoryListing {
  entries: ({ page: string; file: FilePath } | { folder: Directory })[];
  navigationFile: FilePath | undefined;
  /** A `nav.json` in another case, which the build's glob, matching by code point, never reads. */
  ignoredFiles: FilePath[];
  /** The folders and Markdown files kept for `<include>`, as an entry would name them. */
  snippetNames: string[];
}

/** A subfolder of the directory being walked, walked already. */
interface WalkedFolder {
  name: string;
  directory: DirectoryPath;
  /** `content/api`, where the reference is mounted, which is a folder in the sidebar whatever it holds. */
  isApiChild: boolean;
  scan: DirectoryScan;
}

/**
 * The walk of `ContentTree.navigation`. Children first, because a directory counts as one of its
 * parent's children only when a page sits somewhere beneath it, and each directory's errors go
 * ahead of its children's, so the report still reads top down.
 */
class NavigationWalk {
  public readonly ignoredFiles: FilePath[] = [];

  constructor(
    private readonly navigationFiles: ContentFile[],
    private readonly specs: PortalSpec[],
    private readonly sourceDirectory: DirectoryPath
  ) {}

  public visit(directory: Directory, isContentRoot: boolean, isApiDirectory: boolean): DirectoryScan {
    const listing = NavigationWalk.listing(directory);
    this.ignoredFiles.push(...listing.ignoredFiles);

    const entries = listing.entries.map((entry) =>
      'folder' in entry ? this.walk(entry.folder, isContentRoot) : entry
    );
    const folders = entries.flatMap((entry) => ('scan' in entry ? [entry] : []));
    const pages = entries.flatMap((entry) => ('page' in entry ? [entry] : []));
    const holdsPage = pages.length > 0 || folders.some(({ scan }) => scan.holdsPage);
    const indexPage = pages.find(({ page }) => page === INDEX_NAME)?.file;
    const servingThisAddress = folders
      .filter(({ name, scan }) => scan.servesOwnAddress && GROUP_FOLDER.test(name))
      .map(({ name }) => name);

    // A directory with no page anywhere beneath it becomes no node in the page tree, so naming it
    // would resolve to nothing. Fumadocs would build one for a directory that holds only a
    // `nav.json`, but the template drops it again to keep to this rule.
    const isFolder = ({ scan, isApiChild }: WalkedFolder): boolean => scan.holdsPage && !isApiChild;
    const folderNames = folders.filter(isFolder).map(({ name }) => name);
    const childNames = entries.flatMap((entry) => {
      if ('page' in entry) {
        return [entry.page];
      }
      return isFolder(entry) ? [entry.name] : [];
    });
    const { errors, navigation } = this.checkedNavigation(listing.navigationFile, {
      isContentRoot,
      isApiDirectory,
      // The reference's own directory is a folder in the sidebar however few pages the user
      // keeps in it, because the specification sections are mounted there.
      becomesFolder: holdsPage || isApiDirectory,
      childNames: this.withMountedChildren(childNames, pages, isContentRoot, isApiDirectory),
      // The reference is not among them: `api` is ruled on by name, at the root and in `tabs` alike.
      folderNames,
      emptyFolders: folders.filter(({ scan, isApiChild }) => !scan.holdsPage && !isApiChild).map(({ name }) => name),
      snippetNames: listing.snippetNames,
      // At the content root, the address such a folder serves is the home page's.
      homePageFolders: isContentRoot ? servingThisAddress : []
    });

    return {
      holdsPage,
      servesOwnAddress: indexPage !== undefined || servingThisAddress.length > 0,
      navigation,
      indexPage,
      subfolders: new Map(
        folders
          .filter(({ scan, isApiChild }) => scan.holdsPage || isApiChild)
          .map((folder) => [folder.name, { directory: folder.directory, scan: folder.scan }])
      ),
      errors: [...errors, ...folders.flatMap(({ scan }) => scan.errors)]
    };
  }

  private walk(folder: Directory, parentIsContentRoot: boolean): WalkedFolder {
    const name = folder.directoryPath.leafName();
    const isApiChild = parentIsContentRoot && name === API_REFERENCE_NAME;
    return { name, directory: folder.directoryPath, isApiChild, scan: this.visit(folder, false, isApiChild) };
  }

  /** The children an entry can name that no directory of the user's holds: the reference's. */
  private withMountedChildren(
    childNames: string[],
    pages: { page: string }[],
    isContentRoot: boolean,
    isApiDirectory: boolean
  ): string[] {
    // The reference is mounted at `content/api` whether or not a directory is there to see, so it
    // is a child of the content root in every portal, and one entry gets one answer whatever else
    // shares the directory. A page of that name is a second child, and the clash is what says it
    // can never be positioned.
    if (isContentRoot) {
      return [...childNames, API_REFERENCE_NAME];
    }
    if (!isApiDirectory) {
      return childNames;
    }
    // The reference pages are mounted here, one folder per specification. A directory of the same
    // name is that very folder, so it is not listed twice; a page of the same name is a second
    // child, and listed again so the validator sees the clash.
    const names = [...childNames];
    for (const { slug } of this.specs) {
      if (!names.includes(slug) || pages.some(({ page }) => page === slug)) {
        names.push(slug);
      }
    }
    return names;
  }

  private checkedNavigation(
    file: FilePath | undefined,
    context: Omit<NavigationContext, 'label'>
  ): { errors: string[]; navigation: CheckedNavigation | undefined } {
    if (file === undefined) {
      return { errors: [], navigation: undefined };
    }
    const label = file.relativeTo(this.sourceDirectory);
    // An empty file goes through too: the build parses it as JSON and fails on it.
    const contents = this.navigationFiles.find((read) => read.file.isEqual(file))?.contents;
    if (contents === undefined) {
      return { errors: [`${label} could not be read.`], navigation: undefined };
    }
    const checked = PortalNavigation.validate(contents, { label, ...context });
    return checked.isErr()
      ? { errors: checked.error, navigation: undefined }
      : { errors: [], navigation: { file, settings: checked.value } };
  }

  private static listing(directory: Directory): DirectoryListing {
    const items = directory.items.filter((item) => !isSkippedByGlob(itemName(item)));
    const snippets = items.filter((item) => isSnippet(itemName(item)));
    const listing: DirectoryListing = {
      entries: [],
      navigationFile: undefined,
      ignoredFiles: [],
      snippetNames: snippets.flatMap((item) =>
        item instanceof Directory ? itemName(item) : pageName(item.fileName) ?? []
      )
    };
    for (const item of items.filter((item) => !snippets.includes(item))) {
      if (item instanceof Directory) {
        listing.entries.push({ folder: item });
      } else {
        const file = new FilePath(directory.directoryPath, item.fileName);
        const page = pageName(item.fileName);
        if (item.fileName.isEqual(NAVIGATION_FILE)) {
          listing.navigationFile = file;
        } else if (item.fileName.is(NAVIGATION_FILE_NAME)) {
          listing.ignoredFiles.push(file);
        } else if (page !== undefined) {
          listing.entries.push({ page, file });
        }
      }
    }
    return listing;
  }
}
