import { DirectoryPath } from '../file/directoryPath.js';
import { FileName } from '../file/fileName.js';
import { FilePath } from '../file/filePath.js';
import { Endpoint } from './endpoint.js';
import { SuggestedSite } from './config/site-config.js';
import { HtmlFile } from './config/html-file.js';
import { ContentNotices } from './content-notices.js';
import { HtmlNotice, HtmlProblem } from './custom-html.js';
import { GeneratedPages } from './generated-pages.js';
import { ParseFailure } from './openapi-document.js';
import { PercentImage, PortalFailure } from './page.js';
import { PortalConfig } from './portal-config.js';
import { Shared } from './shared.js';
import { UnresolvableReference } from './spec-bundle.js';

/** An OpenAPI document found in `src/spec/` or in a folder merged there, with the slug its section is mounted at. */
export interface PortalSpec {
  slug: string;
  file: FilePath;
  /** Its operations, including those behind a `$ref` path item. */
  endpoints: Endpoint[];
}

/** A part of the source directory that `portal serve` watches, and checks on each save. */
export type WatchedSource = { kind: 'content' | 'spec' } | { kind: 'files'; files: FilePath[] };

/** Which settings in `apimatic.json` give the portal a context plugin, named as the file names them. */
export type PluginSettings = 'none' | SomePluginSettings;

/** The plugin settings of a file that holds at least one. */
export type SomePluginSettings = 'plugin' | 'portal.pluginUrl' | 'both';

/**
 * Why a header or footer file cannot be shown, in `file`: the file `settings` name, or a stylesheet it links from
 * `static/`. Each kind maps to its own message.
 */
export type HtmlFileProblem = { file: FilePath; settings: string[] } & (
  | { kind: 'empty' }
  // A UTF-16 file, as Notepad's "Unicode" and Windows PowerShell 5's `>` write, is one.
  | { kind: 'notUtf8' }
  // `reason` is the message of whatever the file service raised, which nothing here can narrow.
  | { kind: 'unreadable'; reason: string }
  | { kind: 'unreadableStylesheet'; reason: string }
  | ({ kind: 'missingFile' } & MissingLoadedFile)
  | HtmlProblem
);

export type HtmlFileNotice = { file: FilePath } & HtmlNotice;

/** A header or footer file the block names, with the settings that name it: both, when the two are one file. */
export interface NamedHtmlFile {
  named: HtmlFile;
  settings: string[];
  file: FilePath;
}

/** The customer's HTML around every page, written to `portal.frame.json`; a test holds the template's `Frame` equal. */
export interface PortalFrame {
  header: string | null;
  footer: string | null;
}

export interface HtmlFrame {
  html: PortalFrame;
  /** Both files', header first, then their stylesheets'. */
  notices: HtmlFileNotice[];
  /** Both files' `@font-face` rules, each once, which the page's stylesheet declares. */
  fontFaces: string[];
  /** The stylesheets they link from `static/`, which `portal serve` watches with them. */
  stylesheets: FilePath[];
}

/** What `apimatic.json` says on its own, before the header and footer files it names are read. */
export interface ConfigSettings {
  config: PortalConfig;
  generatedPages: GeneratedPages;
  htmlFiles: NamedHtmlFile[];
}

/** What `apimatic.json` decides about a portal, which `portal serve` reads again on every edit. */
export interface PortalSettings extends ConfigSettings {
  frame: HtmlFrame;
  /** Every file the portal loads from `static/`: those the block names, and those its header and footer load. */
  filesFromStatic: FilePath[];
}

/** A validated portal source directory, ready to be built. */
export interface PortalSource extends PortalSettings {
  /**
   * What the only specification says about itself, or null with several. Kept so `portal serve`
   * can judge an edited config without reading the specifications again.
   */
  suggestedSite: SuggestedSite | null;
  specs: PortalSpec[];
  /** `spec/`, whose every file the preview reloads on, as a specification may refer to any of them. */
  specDirectory: DirectoryPath;
  /** Several specifications at the top of `spec/` that no `APIMATIC-META.json` merges, so the SDKs cover one; else none. */
  unmergedSpecs: FilePath[];
  /** API definitions at the top of `spec/` while its folders are merged, which the portal and the SDKs leave out. */
  leftOutSpecs: FilePath[];
  contentDirectory: DirectoryPath | null;
  staticDirectory: DirectoryPath | null;
  shadowedFiles: FileName[];
  contentNotices: ContentNotices;
}

/** What a run's flags change in the portal it builds from the source. */
export interface PortalBuildOptions {
  /** False under `--no-analytics`: the portal loads neither vendor tag, and no `analytics` or `marketing` script. */
  analytics: boolean;
}

/** What the source is read for: `portal generate` builds the portal, `portal serve` previews it. */
export type PortalUse = 'build' | 'preview';

/** Why a source directory could not be written; each variant maps to its own message. */
export type PortalScaffoldProblem =
  | { kind: 'configUnreadable' }
  | { kind: 'configUnwritable' }
  // `reason` is the message of whatever the file service raised, which nothing here can narrow.
  | { kind: 'sourceUnwritable'; reason: string };

/** An address the portal serves a page of its own at: a generated section's, and every one below it, or a single page's. */
export interface ReservedAddress {
  address: string;
  /** What a message says the address is kept for. */
  description: string;
}

/** A page of the user's served at an address the portal keeps for a page of its own. */
export interface ReservedAddressPage {
  file: FilePath;
  /** Where the page would be served, which a `(group)` folder makes differ from its path. */
  address: string;
  keptFor: ReservedAddress;
}

/** Pages of the user's that would be served at one address, which only one of them can have. */
export type SharedAddress = Shared<string>;

/** A file that a page, a header or a footer loads from an address written in it, which the build would not find. */
export interface MissingLoadedFile {
  file: FilePath;
  line: number;
  address: string;
  /** Where the build looks for it; null for a page's image it never looks for: out of `content/`'s copy, or out of `static/`. */
  missing: FilePath | null;
}

/** A file or folder below `content/` whose name fails the build or the preview. */
export interface UnbuildableName {
  path: FilePath | DirectoryPath;
  failsIn: PortalFailure;
  /** What fails in the name; a `$` only fails at its start. */
  characters: string[];
  /** Whether it is a page or a folder of pages, which the sidebar can still show under this name. */
  isShown: boolean;
}

/** A page or snippet's image with a `%` that the build or the preview can't read. */
export interface PagePercentImage extends PercentImage {
  file: FilePath;
}

/** Why `content/` cannot be built; each variant maps to its own message. */
export type ContentProblem =
  | { kind: 'unreadableContent' }
  | { kind: 'groupNamedPages'; pages: FilePath[] }
  | { kind: 'unbuildableNames'; names: UnbuildableName[] }
  | { kind: 'reservedAddresses'; pages: ReservedAddressPage[] }
  | { kind: 'sharedAddresses'; addresses: SharedAddress[] }
  | { kind: 'invalidFrontMatter'; errors: string[] }
  | { kind: 'invalidSnippets'; errors: string[] }
  | { kind: 'invalidNavigation'; errors: string[] }
  | { kind: 'percentImages'; images: PagePercentImage[] }
  | { kind: 'missingImages'; images: MissingLoadedFile[] };

/** How `api transform` would turn the first document in a directory into one the portal reads. */
export interface SpecConversion {
  file: FilePath;
  /** What the document is instead, when it says; null for one that names no format. */
  format: string | null;
  /** Where `api transform --destination` of the document's directory writes it, which is one folder too deep. */
  converted: FilePath;
  others: number;
}

/** Why a file a specification is read from could not be read; `unopened` carries what the file system said. */
export type UnreadableSpecReason =
  | ParseFailure
  | { kind: 'gone' }
  | { kind: 'folder' }
  | { kind: 'unopened'; message: string };

/** Why a source directory cannot be built; each variant maps to its own message. */
export type PortalSourceProblem =
  | { kind: 'missingConfig' }
  // `missingPortal`: the block itself is absent, which is what quickstart sets up.
  | { kind: 'invalidConfig'; errors: string[]; missingPortal: boolean }
  // Every problem found in `content/`, so that one run lists all that a build would refuse.
  | { kind: 'invalidContent'; problems: ContentProblem[] }
  | { kind: 'unreadableSpec'; file: FilePath; referencedBy: FilePath | null; reason: UnreadableSpecReason }
  | { kind: 'missingSpecReference'; missing: FilePath; referencedBy: FilePath }
  | { kind: 'specReferenceOutsideSource'; file: FilePath; referencedBy: FilePath }
  | { kind: 'unresolvableSpecReference'; reference: UnresolvableReference }
  | { kind: 'unreadableMetadata'; file: FilePath }
  // Its `folders` are not read unless a metadata file merges them, and `api transform` writes into one of its own.
  | { kind: 'emptySpecDirectory'; folders: DirectoryPath[] }
  | { kind: 'noFoldersToMerge'; metadata: FilePath }
  // The `folders` that `metadata` names and the platform would not find: not there as spelt, or not inside `spec/`.
  | { kind: 'missingMergedFolders'; metadata: FilePath; folders: DirectoryPath[] }
  | { kind: 'emptyMergedFolders'; metadata: FilePath; folders: DirectoryPath[] }
  // Every file at the top of `folder` that names an API format; the platform builds the folder from one of them.
  | { kind: 'severalSpecsInFolder'; folder: DirectoryPath; files: FilePath[] }
  | { kind: 'noOpenApiSpec'; conversion: SpecConversion }
  // Each file `apimatic.json` names that the build would not find as spelt, once.
  | { kind: 'missingStaticFiles'; files: FilePath[] }
  // Every problem in both files, so one run lists all that a build would refuse; `portal serve` watches `stylesheets`.
  | { kind: 'invalidHtml'; problems: HtmlFileProblem[]; stylesheets: FilePath[] };
