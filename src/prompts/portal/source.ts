import { log } from '@clack/prompts';
import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { listedInProse } from '../../utils/string-utils.js';
import { ContentNotices, NoTabsListed, UnreadInclude } from '../../types/portal/content-notices.js';
import { SCRIPTS_SETTING } from '../../types/portal/portal-config.js';
import { API_REFERENCE_TOKEN, NAVIGATION_FILE_NAME, TabEntry } from '../../types/portal/portal-navigation.js';
import { PortalFailure } from '../../types/portal/page.js';
import {
  ContentProblem,
  HtmlFileNotice,
  HtmlFileProblem,
  MissingLoadedFile,
  PagePercentImage,
  PortalSourceProblem,
  ReservedAddressPage,
  SharedAddress,
  SpecConversion,
  UnbuildableName,
  UnreadableSpecReason
} from '../../types/portal/portal-source.js';
import { Shared } from '../../types/portal/shared.js';
import { MERGE_SETTINGS } from '../../types/portal/spec-metadata.js';
import { TRANSFORMATIONS_DIRECTORY_NAME } from '../../types/transform-context.js';
import { PortalTab, SharedTabName } from '../../types/portal/portal-tabs.js';
import { FileName } from '../../types/file/fileName.js';
import { FilePath } from '../../types/file/filePath.js';
import {
  CONTENT_DIRECTORY_NAME,
  METADATA_FILE_NAME,
  SOURCE_DIRECTORY_NAME,
  SPEC_DIRECTORY_NAME,
  SPEC_EXTENSIONS,
  STATIC_DIRECTORY_NAME
} from '../../types/project-layout.js';
import { format as f } from '../format.js';
import { HEADER_AND_FOOTER_ERRORS_URL } from './links.js';

const TITLE_EXAMPLE = ['---', 'title: Getting started', '---'].join('\n');

const PREVIEW_COMMAND = f.cmdAlt('apimatic', 'portal', 'serve');

const ROOT_NAVIGATION_FILE = `${CONTENT_DIRECTORY_NAME}/${NAVIGATION_FILE_NAME}`;

const mergeTheFolders = (): string =>
  `set ${f.var(`${MERGE_SETTINGS.configuration}.${MERGE_SETTINGS.mergeApis}`)} to true in an ` +
  `${f.var(METADATA_FILE_NAME)} beside the folders`;

const addingToMergeOrder = (folders: string): string =>
  `adding ${folders} to ${f.var(MERGE_SETTINGS.order)} when the file lists folders`;

export const specDirectoryOf = (sourceDirectory: DirectoryPath): DirectoryPath =>
  sourceDirectory.join(SPEC_DIRECTORY_NAME);

export const specPath = (sourceDirectory: DirectoryPath): string => f.path(specDirectoryOf(sourceDirectory));

export const contentPath = (sourceDirectory: DirectoryPath): string =>
  f.path(sourceDirectory.join(CONTENT_DIRECTORY_NAME));

export const staticPath = (sourceDirectory: DirectoryPath): string =>
  f.path(sourceDirectory.join(STATIC_DIRECTORY_NAME));

const relative = (file: FilePath, sourceDirectory: DirectoryPath): string => f.var(file.relativeTo(sourceDirectory));

const listed = (files: FilePath[], sourceDirectory: DirectoryPath): string =>
  listedInProse(files.map((file) => relative(file, sourceDirectory)));

export const sharedLines = <Key>(claims: Shared<Key>[], sourceDirectory: DirectoryPath): string =>
  claims.map(({ key, files }) => `  • ${f.var(String(key))}: ${listed(files, sourceDirectory)}`).join('\n');

// Windows and macOS find `Logo.png` as `logo.png`, and the hosts a portal is published to do not.
const CASE_HINT = 'file names are case-sensitive.';
const CASE_SENTENCE = 'File names are case-sensitive.';

export const STATIC_FROM_ROOT = `${SOURCE_DIRECTORY_NAME}/${STATIC_DIRECTORY_NAME}`;

/** Each hint once, set apart under all the messages it covers, then the docs page to read when there is one. */
function reportHints(hints: (string | null)[], docs: string | null = null): void {
  const lines = [...new Set(hints)].flatMap((hint) => (hint === null ? [] : [`Hint: ${hint}`]));
  const told = docs === null ? lines : [...lines, `See ${f.link(docs)}`];
  if (told.length > 0) {
    log.message(told.join('\n'));
  }
}

/** Each file once, in the order it first comes, with its items in theirs. */
function byFile<Item extends { file: FilePath }>(items: Item[]): [FilePath, Item[]][] {
  const files = new Map<string, [FilePath, Item[]]>();
  for (const item of items) {
    const group = files.get(item.file.toString()) ?? [item.file, []];
    group[1].push(item);
    files.set(item.file.toString(), group);
  }
  return [...files.values()];
}

/** The file's name, then each of its lines under it. */
const underFile = (file: FilePath, lines: string[], sourceDirectory: DirectoryPath): string =>
  [relative(file, sourceDirectory), ...lines.map((line) => `  ${line}`)].join('\n');

const transformCommand = (flags: string[]): string =>
  [f.cmdAlt('apimatic', 'api', 'transform'), f.flag('format', 'openapi3yaml'), ...flags].join(' ');

// Quickstart refuses a spec for the same reason, and has to point at the same fix.
export const convertToOpenApi3 = (): string =>
  `Convert it with ${transformCommand([f.flag('file', '<your spec>')])}, and use the file it writes into a ` +
  `${f.var(TRANSFORMATIONS_DIRECTORY_NAME)} folder.`;

function reportSpecConversion({ file, format, converted, others }: SpecConversion) {
  const name = f.var(file.name().toString());
  const directory = f.path(file.directory());
  log.error(`No OpenAPI 3.x document found in ${directory}.` + (format === null ? '' : ` ${name} is ${format}.`));
  const command = transformCommand([
    f.flag('file', f.relative(file)),
    f.flag('destination', f.relative(file.directory()))
  ]);
  const convert = format === null ? `If ${name} is an API definition in another format, convert` : 'Convert';
  const documents = others === 1 ? 'document' : `${others} documents`;
  log.message(
    `${convert} it with:\n` +
      `  ${command}\n` +
      `then move ${f.relativePath(converted)} up into ${directory}, in place of ${name}.` +
      (others === 0 ? '' : ` Convert the other ${documents} the same way.`)
  );
}

function unreadableBecause(reason: UnreadableSpecReason): string {
  switch (reason.kind) {
    case 'empty':
      return 'it is empty';
    case 'noValue':
      return 'it holds no value';
    case 'noKey':
      return 'it is not JSON, and the portal reads YAML only when it holds a key';
    case 'gone':
      return 'it is no longer there';
    case 'folder':
      return 'it is a folder';
    case 'invalid':
    case 'unopened':
      return reason.message;
  }
}

const settingNames = ({ settings }: HtmlFileProblem): string =>
  listedInProse(settings.map((setting) => f.var(setting)));

// Said the same of an image a page shows and of a file a header, a footer or a stylesheet loads.
const missingLoadedFile = ({ address, missing }: MissingLoadedFile): string =>
  missing === null ? `${f.var(address)} is an invalid image path.` : `${f.var(address)} was not found.`;

const SCRIPT_FIX = 'Put the code in a separate script file.';

/** After the file's name for a problem with the whole file, else after the number of its line. */
function htmlProblemSentence(problem: HtmlFileProblem): string {
  switch (problem.kind) {
    case 'empty':
      return `is empty. Add HTML to it, or remove ${settingNames(problem)}.`;
    case 'notUtf8':
      return 'is not UTF-8. Save it as UTF-8.';
    case 'unreadable':
    case 'unreadableStylesheet':
      return `could not be read: ${problem.reason}.`;
    case 'script':
      return problem.loadsFile
        ? `${f.var('<script>')} is not allowed. List it in ${f.var(SCRIPTS_SETTING)}.`
        : `${f.var('<script>')} is not allowed. ${SCRIPT_FIX}`;
    case 'eventAttribute':
      return `${f.var(problem.attribute)} is not allowed. ${SCRIPT_FIX}`;
    case 'javascriptAddress':
      return `${f.var('javascript:')} links are not allowed. ${SCRIPT_FIX}`;
    case 'srcdoc':
      return `${f.var('srcdoc')} is not allowed. Use ${f.var('src')} instead.`;
    case 'pageTag':
      return `${f.var('<' + problem.tag + '>')} is not allowed.`;
    case 'plaintext':
      return `${f.var('<plaintext>')} is not allowed. Use ${f.var('<pre>')} instead.`;
    case 'unreadableCss':
      return `CSS error: ${problem.reason}.`;
    case 'relativeAddress':
      return `${f.var(problem.address)} is an invalid address.`;
    case 'missingFile':
      return missingLoadedFile(problem);
  }
}

function htmlProblemHint(problem: HtmlFileProblem): string | null {
  switch (problem.kind) {
    case 'relativeAddress':
      return `start with ${f.var('https://')} for another site, or ${f.var('/')} for a page or file of this portal.`;
    case 'missingFile':
      return CASE_HINT;
    case 'empty':
    case 'notUtf8':
    case 'unreadable':
    case 'unreadableStylesheet':
    case 'script':
    case 'eventAttribute':
    case 'javascriptAddress':
    case 'srcdoc':
    case 'pageTag':
    case 'plaintext':
    case 'unreadableCss':
      return null;
  }
}

function htmlNoticeSentence(notice: HtmlFileNotice): string {
  switch (notice.kind) {
    case 'linkDropped':
      return `${f.var('<link>')} is not supported.`;
    case 'importDropped':
      return `${f.var('@import')} is not supported. Copy the imported CSS into this file.`;
    case 'pageSelector':
      return `${f.var(notice.selector)} is not supported. Use ${f.var(notice.instead)} instead.`;
  }
}

function htmlNoticeHint(notice: HtmlFileNotice): string | null {
  switch (notice.kind) {
    case 'linkDropped':
      return `save the stylesheet in ${f.var(STATIC_FROM_ROOT)} and link it as ${f.var('/css/site.css')}.`;
    case 'importDropped':
    case 'pageSelector':
      return null;
  }
}

const folderNames = (folders: DirectoryPath[], sourceDirectory: DirectoryPath): string =>
  listedInProse(folders.map((folder) => f.var(folder.relativeTo(sourceDirectory))));

function reportMissingMergedFolders(metadata: FilePath, folders: DirectoryPath[], sourceDirectory: DirectoryPath) {
  const [verb, noun] = folders.length === 1 ? ['is', 'a folder'] : ['are', 'folders'];
  log.error(
    `${relative(metadata, sourceDirectory)} merges ${folderNames(folders, sourceDirectory)}, which ${verb} not ` +
      `${noun} inside ${specPath(sourceDirectory)}.`
  );
  log.message(
    `Name each folder in ${f.var(MERGE_SETTINGS.order)} by its path from the file, spelt as on disk, case included.`
  );
}

function reportEmptyMergedFolders(metadata: FilePath, folders: DirectoryPath[], sourceDirectory: DirectoryPath) {
  const [verb, add] =
    folders.length === 1
      ? ['holds', 'its OpenAPI 3.x document to the top of the folder']
      : ['hold', "each one's OpenAPI 3.x document to the top of its folder"];
  log.error(
    `${relative(metadata, sourceDirectory)} merges ${folderNames(folders, sourceDirectory)}, which ${verb} no API ` +
      `definition.`
  );
  log.message(`Add ${add}, or list only the folders to merge in ${f.var(MERGE_SETTINGS.order)}.`);
}

function reportMissingStaticFiles(files: FilePath[], sourceDirectory: DirectoryPath): void {
  for (const file of files) {
    log.error(`${relative(file, sourceDirectory)} was not found.`);
  }
  reportHints([CASE_HINT]);
}

/** A problem with a whole file on a line of its own; the others under their file, a line each. */
function reportHtmlProblems(problems: HtmlFileProblem[], sourceDirectory: DirectoryPath): void {
  for (const [file, ofFile] of byFile(problems)) {
    const onLines = ofFile.flatMap((problem) =>
      'line' in problem ? [`line ${problem.line}: ${htmlProblemSentence(problem)}`] : []
    );
    for (const problem of ofFile.filter((each) => !('line' in each))) {
      log.error(`${relative(file, sourceDirectory)} ${htmlProblemSentence(problem)}`);
    }
    if (onLines.length > 0) {
      log.error(underFile(file, onLines, sourceDirectory));
    }
  }
  reportHints(problems.map(htmlProblemHint), HEADER_AND_FOOTER_ERRORS_URL);
}

/**
 * Shared by `portal generate` and `portal serve`: both read the same source directory, so
 * a broken one has to be explained the same way in both.
 */
export function reportSourceProblem(problem: PortalSourceProblem, sourceDirectory: DirectoryPath): void {
  switch (problem.kind) {
    case 'missingConfig': {
      log.error(`No ${f.var(APIMATIC_CONFIG_FILE_NAME)} found in ${f.path(sourceDirectory)}.`);
      return;
    }
    case 'invalidConfig': {
      log.error(`The ${f.var(APIMATIC_CONFIG_FILE_NAME)} in ${f.path(sourceDirectory)} is not valid:`);
      log.message(problem.errors.map((error) => `  • ${error}`).join('\n'));
      return;
    }
    case 'invalidContent': {
      reportContentProblems(problem.problems, sourceDirectory);
      return;
    }
    case 'unreadableSpec': {
      const file = relative(problem.file, sourceDirectory);
      const why = unreadableBecause(problem.reason);
      log.error(
        problem.referencedBy === null
          ? `${file} could not be read: ${why}.`
          : `${file}, which ${relative(problem.referencedBy, sourceDirectory)} refers to, could not be read: ${why}.`
      );
      return;
    }
    case 'missingSpecReference': {
      const referencedBy = relative(problem.referencedBy, sourceDirectory);
      log.error(`${referencedBy} refers to ${relative(problem.missing, sourceDirectory)}, which was not found.`);
      reportHints([`a ${f.var('$ref')} is read from the folder of the file it is in. ${CASE_SENTENCE}`]);
      return;
    }
    case 'specReferenceOutsideSource': {
      const written = problem.file.relativeTo(problem.referencedBy.directory());
      log.error(
        `${relative(problem.referencedBy, sourceDirectory)} refers to ${f.var(written)}, which is outside ` +
          `${f.var(SOURCE_DIRECTORY_NAME)}.`
      );
      return;
    }
    case 'unresolvableSpecReference': {
      const { file, ref } = problem.reference;
      const writtenIn = relative(file, sourceDirectory);
      log.error(
        ref === ''
          ? `${writtenIn} has an empty ${f.var('$ref')}.`
          : `${writtenIn} has the ${f.var('$ref')} ${f.var(ref)}, which the portal cannot resolve.`
      );
      log.message(
        `A ${f.var('$ref')} names a part of the file it is in as ${f.var('#/components/schemas/Pet')}, ` +
          `and a part of another as ${f.var('./pets.yaml#/Pet')}.`
      );
      return;
    }
    case 'unreadableMetadata': {
      log.error(`${relative(problem.file, sourceDirectory)} could not be read as JSON.`);
      return;
    }
    case 'missingStaticFiles': {
      reportMissingStaticFiles(problem.files, sourceDirectory);
      return;
    }
    case 'invalidHtml': {
      reportHtmlProblems(problem.problems, sourceDirectory);
      return;
    }
    case 'emptySpecDirectory': {
      const extensions = listedInProse(
        SPEC_EXTENSIONS.map((extension) => f.var(extension)),
        'or'
      );
      const message =
        `${specPath(sourceDirectory)} has no API definition. Add your OpenAPI 3.x document to it as a ` +
        `${extensions} file.`;
      log.error(message);
      if (problem.folders.length > 0) {
        const folders = listedInProse(problem.folders.map((folder) => f.var(folder.leafName())));
        log.message(
          `A document in a folder inside it, such as ${folders}, is not read. Move it up, or to keep one API ` +
            `to a folder, ${mergeTheFolders()}.`
        );
      }
      return;
    }
    case 'noFoldersToMerge': {
      log.error(
        `${relative(problem.metadata, sourceDirectory)} merges the folders of ${specPath(sourceDirectory)}, which ` +
          `has none.`
      );
      log.message(
        `Put each API definition in a folder of its own there, or turn off ${f.var(MERGE_SETTINGS.mergeApis)} in ` +
          `the file.`
      );
      return;
    }
    case 'missingMergedFolders': {
      reportMissingMergedFolders(problem.metadata, problem.folders, sourceDirectory);
      return;
    }
    case 'emptyMergedFolders': {
      reportEmptyMergedFolders(problem.metadata, problem.folders, sourceDirectory);
      return;
    }
    case 'severalSpecsInFolder': {
      const shared = f.var(problem.folder.join('shared').relativeTo(sourceDirectory));
      log.error(
        `${listed(problem.files, sourceDirectory)} are each an API definition, but a folder that ` +
          `${f.var(METADATA_FILE_NAME)} merges holds one at its top, and the SDKs are built from one of them only.`
      );
      log.message(
        `Keep the definition there and move each of the others: shared parts into a folder inside it, such as ` +
          `${shared}, and another API into a folder of its own, ${addingToMergeOrder('the new folders')}.`
      );
      return;
    }
    case 'noOpenApiSpec': {
      reportSpecConversion(problem.conversion);
      return;
    }
  }
}

/** Each problem in turn, so one run lists everything a build would refuse in `content/`. */
export function reportContentProblems(problems: ContentProblem[], sourceDirectory: DirectoryPath): void {
  for (const problem of problems) {
    reportContentProblem(problem, sourceDirectory);
  }
}

function reportContentProblem(problem: ContentProblem, sourceDirectory: DirectoryPath): void {
  switch (problem.kind) {
    case 'unreadableContent': {
      log.error(
        `${contentPath(sourceDirectory)} could not be read. Check that it and every ` +
          `directory beneath it can be listed.`
      );
      return;
    }
    case 'groupNamedPages': {
      const names = listed(problem.pages, sourceDirectory);
      const one = problem.pages.length === 1;
      log.error(
        `${names} ${one ? 'is' : 'are'} named like a ${f.var('(group)')} folder, which is left out of every ` +
          `address, so the build cannot serve ${one ? 'it' : 'them'}. Rename ${one ? 'the file' : 'each file'}.`
      );
      return;
    }
    case 'unbuildableNames': {
      reportRefusedNames(problem.names, sourceDirectory);
      return;
    }
    case 'reservedAddresses': {
      reportReservedAddresses(problem.pages, sourceDirectory);
      return;
    }
    case 'sharedAddresses': {
      reportSharedAddresses(problem.addresses, sourceDirectory);
      return;
    }
    case 'invalidFrontMatter': {
      log.error(`The front matter of pages in ${f.path(sourceDirectory)} would fail the build:`);
      log.message(problem.errors.map((error) => `  • ${error}`).join('\n'));
      log.message(`Start each page with front matter that gives its title, for example:\n${TITLE_EXAMPLE}`);
      return;
    }
    case 'invalidSnippets': {
      log.error(`Pages can't include these files in ${f.path(sourceDirectory)}:`);
      log.message(problem.errors.map((error) => `  • ${error}`).join('\n'));
      return;
    }
    case 'invalidNavigation': {
      log.error(`The page order in ${f.path(sourceDirectory)} could not be applied:`);
      log.message(problem.errors.map((error) => `  • ${error}`).join('\n'));
      return;
    }
    case 'percentImages': {
      reportPercentImages(problem.images, sourceDirectory, log.error);
      return;
    }
    case 'missingImages': {
      reportMissingImages(problem.images, sourceDirectory);
      return;
    }
  }
}

function reportMissingImages(images: MissingLoadedFile[], sourceDirectory: DirectoryPath): void {
  for (const [page, ofPage] of byFile(images)) {
    const lines = ofPage.map((image) => `line ${image.line}: ${missingLoadedFile(image)}`);
    log.error(underFile(page, lines, sourceDirectory));
  }
  const staticFolder = f.var(STATIC_FROM_ROOT);
  const readFrom = `a path starting with ${f.var('/')} is read from ${staticFolder}, any other from the page's folder.`;
  reportHints([images.some(({ missing }) => missing !== null) ? `${readFrom} ${CASE_SENTENCE}` : readFrom]);
}

function reportPercentImages(
  images: PagePercentImage[],
  sourceDirectory: DirectoryPath,
  report: (message: string) => void
): void {
  const reasonFor = ({ isInPath, failsIn }: PagePercentImage): string => {
    if (!isInPath) return `has a ${f.var('%')} the build can't read.`;
    const inPath = `is a file with a ${f.var('%')} in its path`;
    return failsIn === 'build' ? `${inPath}.` : `${inPath}, which ${PREVIEW_COMMAND} can't show.`;
  };
  for (const [page, ofPage] of byFile(images)) {
    const lines = ofPage.map((image) => `line ${image.line}: ${f.var(image.address)} ${reasonFor(image)}`);
    report(underFile(page, lines, sourceDirectory));
  }
  const escape =
    `write a ${f.var('%')} that starts no escape as ${f.var('%25')}. ` +
    `The build reads only UTF-8 escapes, such as ${f.var('%C3%A9')} for ${f.var('é')}.`;
  const rename = `rename the image or its folder without the ${f.var('%')}, and change the address to match.`;
  reportHints(images.map(({ isInPath }) => (isInPath ? rename : escape)));
}

function reportRefusedNames(names: UnbuildableName[], sourceDirectory: DirectoryPath): void {
  const fails = (where: PortalFailure) => names.some(({ failsIn }) => failsIn === where);
  const verbs = [...(fails('build') ? ['built'] : []), ...(fails('preview') ? ['previewed'] : [])];
  reportNames(names, `the portal can't be ${verbs.join(' or ')} with`, sourceDirectory, log.error);
}

/** Says of `names` that each has characters `failure`, then what to do about them. */
function reportNames(
  names: UnbuildableName[],
  failure: string,
  sourceDirectory: DirectoryPath,
  report: (message: string) => void
): void {
  if (names.length === 0) {
    return;
  }
  const [first, ...others] = names;
  const one = others.length === 0;
  const inName = (character: string) => (character === '$' ? `${f.var(character)} at the start` : f.var(character));
  // `DirectoryPath.relativeTo` puts a `./` first, which the files in the list don't have.
  const named = (path: UnbuildableName['path']) =>
    relative(FilePath.resolve(sourceDirectory, path.toString()), sourceDirectory);
  const lines = names.map(({ path, characters }) => `  • ${named(path)}: ${listedInProse(characters.map(inName))}`);
  const oneCharacter = one && first.characters.length === 1;
  report(
    `${one ? 'A name' : 'Names'} in ${f.path(sourceDirectory)} ${one ? 'has' : 'have'} ` +
      `${oneCharacter ? 'a character' : 'characters'} ${failure}:`
  );
  log.message(lines.join('\n'));

  const kind = first.path instanceof DirectoryPath ? 'folder' : 'file';
  const renamed = one ? `the ${kind}` : 'each file or folder';
  const users = `a ${f.var(NAVIGATION_FILE_NAME)}, an ${f.var('<include>')} or a link`;
  const hints = [`Rename ${renamed}, and change its name wherever ${users} uses it.`];
  const shown = names.filter(({ isShown }) => isShown).map(({ path }) => path);
  const page = shown.find((path) => path instanceof FilePath);
  if (page !== undefined) {
    hints.push(`A page's title can still have ${oneCharacter ? 'it' : 'them'}, in quotes:\n${titleExample(page)}`);
  }
  if (shown.some((path) => path instanceof DirectoryPath)) {
    hints.push(
      `To keep a folder's name in the sidebar, set it as ${f.var('title')} in the folder's ${f.var(
        NAVIGATION_FILE_NAME
      )}.`
    );
  }
  log.message(hints.join('\n'));
}

/** In single quotes, where YAML reads a `\` as it is. */
const titleExample = (page: FilePath): string => {
  const title = page.name().withoutExtension().toString().replaceAll("'", "''");
  return ['---', `title: '${title}'`, '---'].join('\n');
};

function reportFailingNames(names: UnbuildableName[], sourceDirectory: DirectoryPath): void {
  const failingIn = (where: PortalFailure) => names.filter(({ failsIn }) => failsIn === where);
  const unpreviewable = `the portal builds with, but ${PREVIEW_COMMAND} can't show`;
  reportNames(failingIn('preview'), unpreviewable, sourceDirectory, log.warn);
  const onNewerNode = "the portal can't be built with on Node.js 24 and later";
  reportNames(failingIn('newerNode'), onNewerNode, sourceDirectory, log.warn);
}

function reportReservedAddresses(pages: ReservedAddressPage[], sourceDirectory: DirectoryPath): void {
  const one = pages.length === 1;
  const lines = pages.map(({ file, address, keptFor }) => {
    const within = address === keptFor.address ? '' : `, under ${f.var(keptFor.address)}`;
    return `  • ${relative(file, sourceDirectory)}, at ${f.var(address)}${within}, which is kept for ${
      keptFor.description
    }`;
  });
  log.error(
    one
      ? `A page in ${f.path(sourceDirectory)} would be served where the portal puts pages of its own:`
      : `Pages in ${f.path(sourceDirectory)} would be served where the portal puts pages of its own:`
  );
  log.message(lines.join('\n'));
  log.message(one ? 'Rename or move the page.' : 'Rename or move each page.');
}

function reportSharedAddresses(addresses: SharedAddress[], sourceDirectory: DirectoryPath): void {
  const one = addresses.length === 1;
  log.error(
    `Pages in ${f.path(sourceDirectory)} would share ${one ? 'an address' : 'addresses'}, but only one page ` +
      `can be served at each:`
  );
  log.message(sharedLines(addresses, sourceDirectory));
  log.message(
    `Rename or move all but one ${one ? 'of them' : 'page at each address'}. A page in a ${f.var(
      '(group)'
    )} folder is served as if the folder were not there, and an ${f.var('index')} page at its folder's address.`
  );
}

export function reportHtmlNotices(notices: HtmlFileNotice[], sourceDirectory: DirectoryPath): void {
  for (const [file, ofFile] of byFile(notices)) {
    const lines = ofFile.map((notice) => `line ${notice.line}: ${htmlNoticeSentence(notice)}`);
    log.warn(underFile(file, lines, sourceDirectory));
  }
  reportHints(notices.map(htmlNoticeHint));
}

export function reportShadowedFiles(shadowed: FileName[]): void {
  if (shadowed.length === 0) {
    return;
  }
  const names = listedInProse(shadowed.map((fileName) => f.var(fileName.toString())));
  const replaces = shadowed.length === 1 ? 'replaces the file' : 'replace the files';
  log.warn(`${names} in ${f.var('static')} ${replaces} the portal would have generated.`);
}

export function reportUnmergedSpecs(files: FilePath[], sourceDirectory: DirectoryPath): void {
  if (files.length === 0) {
    return;
  }
  const names = listed(files, sourceDirectory);
  log.warn(
    `${names} are separate API definitions, and the SDKs are generated from one of them only. To cover them all, ` +
      `give each its own folder and ${mergeTheFolders()}.`
  );
}

export function reportLeftOutSpecs(files: FilePath[], sourceDirectory: DirectoryPath): void {
  if (files.length === 0) {
    return;
  }
  const [verb, pronoun, moved, folders] =
    files.length === 1 ? ['is', 'it', 'it', 'folder'] : ['are', 'them', 'each', 'folders'];
  log.warn(
    `${listed(files, sourceDirectory)} ${verb} left out of the portal and the SDKs, as ` +
      `${f.var(METADATA_FILE_NAME)} merges only the folders beside it. To include ${pronoun}, move ${moved} into ` +
      `a folder of its own, ${addingToMergeOrder(`the ${folders}`)}.`
  );
}

export function reportIgnoredNavigationFiles(files: FilePath[], sourceDirectory: DirectoryPath): void {
  if (files.length === 0) {
    return;
  }
  const names = listed(files, sourceDirectory);
  const verb = files.length === 1 ? 'is' : 'are';
  // Not "rename it": on a case-sensitive filesystem a correctly named file may already sit
  // beside it, and the two would then need merging rather than renaming.
  log.warn(
    `${names} ${verb} not read. Only a file named ${f.var(NAVIGATION_FILE_NAME)}, in lower case, orders the pages.`
  );
}

export function reportContentNotices(notices: ContentNotices, sourceDirectory: DirectoryPath): void {
  reportHiddenPages(notices.hiddenPages, sourceDirectory);
  reportUnpublishedPages(notices.unpublishedPages, sourceDirectory);
  reportUnreadIncludes(notices.unreadIncludes, sourceDirectory);
  reportIgnoredNavigationFiles(notices.ignoredNavigationFiles, sourceDirectory);
  reportSharedTabNames(notices.sharedTabNames, sourceDirectory);
  reportNoTabsListed(notices.noTabsListed, sourceDirectory);
  reportUnseenHomeTitle(notices.unseenHomeTitle, sourceDirectory);
  reportFailingNames(notices.failingNames, sourceDirectory);
  reportPercentImages(notices.failingImages, sourceDirectory, log.warn);
}

/** Nothing names these root nodes and no `tabs` says they are no tab, so the choice is put once per build. */
export function reportNoTabsListed(notice: NoTabsListed | undefined, sourceDirectory: DirectoryPath): void {
  if (notice === undefined) {
    return;
  }
  const name = (entry: TabEntry): string => {
    switch (entry.kind) {
      case 'apiReference':
        return 'the API reference';
      case 'generated':
        return entry.section.title;
      case 'folder':
        return `'${entry.name}'`;
    }
  };
  const token = (entry: TabEntry): string => {
    switch (entry.kind) {
      case 'apiReference':
        return API_REFERENCE_TOKEN;
      case 'generated':
        return entry.section.token;
      case 'folder':
        return entry.name;
    }
  };
  const names = listedInProse(notice.unplaced.map(name));
  const listing = f.var(`"tabs": ${JSON.stringify(notice.unplaced.map(token))}`);
  const file = notice.file === undefined ? undefined : relative(notice.file, sourceDirectory);
  const cause = file === undefined ? `There is no ${f.var(ROOT_NAVIGATION_FILE)}` : `${file} has no ${f.var('tabs')}`;
  const add = file === undefined ? 'Add the file with' : 'Add';
  log.warn(
    `${cause}, so nothing is a tab: the header shows no tab bar, and ${names} are folders in Home's sidebar. ` +
      `${add} ${listing} to show them as tabs, or ${f.var('"tabs": []')} to keep this sidebar.`
  );
}

export function reportUnseenHomeTitle(file: FilePath | undefined, sourceDirectory: DirectoryPath): void {
  if (file === undefined) {
    return;
  }
  log.warn(
    `${relative(file, sourceDirectory)} names the Home tab with ${f.var('title')}, but Home is the only tab ` +
      `and one tab draws no tab bar, so the name shows nowhere. Name a tab in ${f.var('tabs')}, or remove the setting.`
  );
}

export function reportSharedTabNames(shared: SharedTabName[], sourceDirectory: DirectoryPath): void {
  if (shared.length === 0) {
    return;
  }
  const describe = ({ owner, namedBy }: PortalTab): string => {
    const titledIn = namedBy === null ? '' : ` (titled in ${relative(namedBy, sourceDirectory)})`;
    switch (owner.kind) {
      case 'home':
        return `the Home tab${titledIn}`;
      case 'apiReference':
        return `the API reference${titledIn}`;
      case 'generated':
        return `the tab of ${owner.section.description}`;
      case 'folder': {
        const folder = `the tab of the ${f.var(owner.directory.leafName())} folder`;
        return namedBy === null ? `${folder} (named after the folder)` : `${folder}${titledIn}`;
      }
    }
  };
  const spellings = (tabs: PortalTab[]) =>
    listedInProse([...new Set(tabs.map(({ name }) => name))].map((name) => f.var(name)));
  log.warn('More than one tab has the same name, or one that differs only in case, so readers cannot tell them apart:');
  log.message(shared.map(({ tabs }) => `  • ${spellings(tabs)}: ${listedInProse(tabs.map(describe))}`).join('\n'));
  log.message(
    `Rename all but one tab of each name with a ${f.var('title')} in its folder's ` +
      `${f.var(NAVIGATION_FILE_NAME)}, or in ${f.var(ROOT_NAVIGATION_FILE)} for the Home tab; the SDKs and ` +
      `Context Plugin sections keep their names.`
  );
}

function reportUnpublishedPages(files: FilePath[], sourceDirectory: DirectoryPath): void {
  if (files.length === 0) {
    return;
  }
  const [verb, pronoun] = files.length === 1 ? ['is', 'it'] : ['are', 'them'];
  log.warn(
    `${listed(files, sourceDirectory)} ${verb} not published. A file or folder whose name starts with ${f.var('_')} ` +
      `is only there for pages to include. To publish ${pronoun}, take the ${f.var('_')} off the name.`
  );
}

function reportUnreadIncludes(includes: UnreadInclude[], sourceDirectory: DirectoryPath): void {
  if (includes.length === 0) {
    return;
  }
  const names = listedInProse(includes.map(({ file, line }) => f.var(`${file.relativeTo(sourceDirectory)}:${line}`)));
  const [verb, noun] = includes.length === 1 ? ['has', 'page'] : ['have', 'pages'];
  log.warn(
    `${names} ${verb} an ${f.var('<include>')}, which works only in an ${f.var('.mdx')} page: readers see its path ` +
      `in place of the file. Rename the ${noun} to ${f.var('.mdx')}.`
  );
}

export function reportHiddenPages(files: FilePath[], sourceDirectory: DirectoryPath): void {
  if (files.length === 0) {
    return;
  }
  const names = listed(files, sourceDirectory);
  const [verb, pronoun] = files.length === 1 ? ['sits', 'it'] : ['sit', 'them'];
  log.warn(
    `${names} ${verb} inside a specification's section under ${f.var('content/api')}, which lists only ` +
      `its own reference pages, so ${pronoun} will not appear in the sidebar. Move ${pronoun} elsewhere ` +
      `in ${f.var('content')}.`
  );
}
