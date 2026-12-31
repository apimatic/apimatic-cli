import { frontmatter } from 'fumadocs-core/content/md/frontmatter';
import type { pageSchema } from 'fumadocs-core/source/schema';
import { err, ok, Result } from 'neverthrow';
import { defaultTreeAdapter, DefaultTreeAdapterTypes, html, parseFragment } from 'parse5';
import styleToJs from 'style-to-js';
import { errorMessage } from '../../utils/error-utils.js';
import { isJsonObject } from '../../utils/json-utils.js';
import { FileName } from '../file/fileName.js';
import { isEventAttribute } from './custom-html.js';

/** What the build reads from a page's front matter that the CLI needs. */
export interface PageFrontMatter {
  /** What the sidebar and a tab name the page by. */
  title: string;
}

/** An image the build imports, where it looks for the file, and the path it looks up there. */
export interface PageImage {
  /** As the page writes it: a Markdown image's address, or the `src` of an `<img>` in an `.mdx` page, trimmed. */
  url: string;
  line: number;
  /** An image written as `/…` is read from the static directory, any other from beside its page. */
  from: 'static' | 'page';
  /** Decoded, without its query or fragment, with `/` between segments. */
  path: string;
}

/** HTML in a `.md` page or snippet that the build leaves out of the page, or reads another way than meant. */
export type PageHtmlNotice =
  // `loadsFile` for one with a `src`, a script file already, which `portal.scripts` loads instead.
  | { kind: 'script'; line: number; loadsFile: boolean }
  | { kind: 'headTag'; line: number; tag: string }
  | { kind: 'eventAttribute'; line: number; attribute: string }
  // Not CSS, which stops the build when MDX reads it, so the build leaves the attribute out.
  | { kind: 'invalidStyle'; line: number; style: string }
  // `takes` is how far the tag reaches: the rest of its own block, or every block after it as well.
  | { kind: 'notClosed'; line: number; tag: string; takes: 'paragraph' | 'page' }
  // Text in angle brackets that names no tag React takes, which the build writes as the text it is.
  | { kind: 'notATag'; line: number; text: string }
  // The language of a pasted code block that the build has no grammar for: the block is shown as plain text.
  | { kind: 'unknownLanguage'; line: number; language: string }
  // The build writes the address as it is and copies no file for it, where it bundles a Markdown image's file.
  | { kind: 'relativeAddress'; line: number; attribute: string; address: string };

/** What the build takes in for a body. */
interface BodyFiles {
  images: PageImage[];
  /** The path of each file its `<include>`s bring in whole, from its own folder. */
  includes: string[];
}

/** A page as the build parses it, its front matter held to the build's schema. */
export interface ParsedPage extends BodyFiles {
  frontMatter: Result<PageFrontMatter, string[]>;
  /** The line of the first `<include>` in a `.md` page. Only MDX reads one, so its path is shown as text. */
  unreadInclude: number | undefined;
  /** None for an `.mdx` page, whose tags are JSX and reach the page as written. */
  htmlNotices: PageHtmlNotice[];
}

/** A snippet as the build parses it into each page that includes it, holding its front matter to no schema. */
export interface ParsedSnippet {
  /** Which only a page needs. */
  hasTitle: boolean;
  /** Fails with why no page can include it, since the build would name the page rather than the snippet. */
  body: Result<BodyFiles, string>;
  /** As a page's: the page that includes a `.md` snippet shows its HTML as it shows its own. */
  htmlNotices: PageHtmlNotice[];
}

type SchemaIssue = NonNullable<ReturnType<typeof pageSchema.safeParse>['error']>['issues'][number];

const EXPECTED: Partial<Record<string, string>> = { string: 'text', boolean: 'true or false' };

interface MarkdownNode {
  type: string;
  value?: string;
  url?: string;
  identifier?: string;
  name?: string | null;
  attributes?: { type: string; name?: string; value?: unknown }[];
  position?: { start: { line: number }; end: { line: number } };
  children?: MarkdownNode[];
}

// A scheme, a drive letter or a network path: none of them names a file the build imports.
const NOT_A_FILE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

// As `rehype-page-html.ts` in the template reads them, which takes each out of the page with a script and a `<base>`.
const HEAD_TAGS = new Set(['title', 'meta', 'link']);

// None has an end tag to leave out.
const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr'
]);

// HTML lets each go without its end tag, so one left open is no slip unless it takes in the blocks after it.
const END_TAG_OPTIONAL = new Set(['li', 'dt', 'dd', 'p', 'rt', 'rp', 'optgroup', 'option']);

// The element the build writes each kind of block as; any other block ends a tag left open in it as a `<div>` does.
const BLOCK_ELEMENTS: Partial<Record<string, string>> = { paragraph: 'p', heading: 'h2' };

// Marks the block after the one being read, to see which of its tags that block ends up inside.
const NEXT_BLOCK = 'data-next-block';

// React takes a tag's name of these alone, and throws for any other when the page renders.
const TAG_NAME_CHARACTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:_.-';

// The class a code block names its language by, as the build's highlighter reads it.
const LANGUAGE_CLASS = 'language-';

// Each names a file its element shows, such as an image, a video or its first frame.
const FILE_ATTRIBUTES = new Set(['src', 'poster']);

/** Parsed once, as the build parses it, `.mdx` as MDX; a body that does not parse is the build's to report. */
export async function parsePage(contents: string, fileName: FileName, label: string): Promise<ParsedPage> {
  const parsed = parsedFrontMatter(contents, label);
  if (parsed.isErr()) {
    return { frontMatter: err([parsed.error]), images: [], includes: [], unreadInclude: undefined, htmlNotices: [] };
  }
  const body = await parsedBody(contents, parsed.value.matter, fileName, label);
  return {
    frontMatter: await checkedFrontMatter(parsed.value, label),
    ...body.map(filesIn).unwrapOr({ images: [], includes: [] }),
    unreadInclude: body.map((tree) => firstIn(tree, unreadIncludeAt)).unwrapOr(undefined),
    htmlNotices: body.isOk() ? await htmlNoticesOf(body.value) : []
  };
}

export async function parseSnippet(contents: string, fileName: FileName, label: string): Promise<ParsedSnippet> {
  const parsed = parsedFrontMatter(contents, label);
  if (parsed.isErr()) {
    return { hasTitle: false, body: err(parsed.error), htmlNotices: [] };
  }
  const { matter, data } = parsed.value;
  const tree = await parsedBody(contents, matter, fileName, label);
  return {
    hasTitle: isJsonObject(data) && data.title !== undefined,
    body: tree.map(filesIn),
    htmlNotices: tree.isOk() ? await htmlNoticesOf(tree.value) : []
  };
}

function parsedFrontMatter(contents: string, label: string): Result<{ matter: string; data: unknown }, string> {
  try {
    return ok(frontmatter(contents));
  } catch (error) {
    const reason = errorMessage(error).split('\n')[0];
    return err(`${label}: its front matter is not valid YAML. ${reason}`);
  }
}

/** Held to the build's own schema, which fails the whole build over one page. */
async function checkedFrontMatter(
  { matter, data }: { matter: string; data: unknown },
  label: string
): Promise<Result<PageFrontMatter, string[]>> {
  if (matter.length === 0) {
    return err([`${label} has no front matter, which is where its title goes.`]);
  }

  // On first use: zod, which the schema is written in, adds a tenth of a second to every command's start.
  const { pageSchema: schema } = await import('fumadocs-core/source/schema');
  const fields = isJsonObject(data) ? data : {};
  // The title is the portal's own rule: Fumadocs names a page without one after its file.
  const checked = schema.required({ title: true }).safeParse(fields);
  if (!checked.success) {
    return err(checked.error.issues.map((issue) => describeIssue(issue, fields, label)));
  }
  // The schema takes an empty title, and the page is then a blank entry in the sidebar.
  if (checked.data.title.trim().length === 0) {
    return err([`${label}: 'title' must not be empty.`]);
  }
  return ok({ title: checked.data.title });
}

function describeIssue(issue: SchemaIssue, fields: Record<string, unknown>, label: string): string {
  const field = issue.path.join('.');
  if (field === 'title') {
    return titleError(fields.title, label);
  }
  // The schema also takes an element for an icon, which front matter can't hold.
  if (field === 'icon') {
    return `${label}: 'icon' must be text.`;
  }
  const expected = issue.code === 'invalid_type' ? EXPECTED[issue.expected] : undefined;
  return expected === undefined
    ? `${label}: '${field}': ${issue.message}.`
    : `${label}: '${field}' must be ${expected}.`;
}

function titleError(title: unknown, label: string): string {
  if (title === undefined) {
    return `${label} has no 'title' in its front matter.`;
  }
  if (title === null) {
    return `${label}: 'title' must not be empty.`;
  }
  return `${label}: 'title' must be text. Put it in quotes if it looks like a number or true or false.`;
}

/** The HTML of one block as written: its tags alone, each on its own line of the page. */
interface WrittenHtml {
  text: string;
  firstLine: number;
  /** The kind of block it stands in, as Markdown names it: `html` for a flow of HTML. */
  blockType: string;
}

/** A block's HTML as parsed, with what saying something of its elements takes. */
interface BlockRead {
  /** What was parsed, up to the end of the block's own HTML. */
  source: string;
  /** Where the block's own HTML starts in `source`, after the element the block is written as. */
  from: number;
  /** A flow of HTML may close its tag in a later block; a sentence cannot, so it is read with the block after it. */
  isSentence: boolean;
  /** Where each tag starts that the block after this one ended up inside. */
  openPastBlock: Set<number>;
  lineAt(within: number | undefined): number;
  isHighlighted(language: string): boolean;
}

/** An element of a block's own HTML, with what its place there says of it. */
interface WrittenElement {
  element: DefaultTreeAdapterTypes.Element;
  /** The tag it stands directly in, where it stands in one. */
  parentTag: string | undefined;
  inSvg: boolean;
}

/** None for an `.mdx` tree, which holds no `html` node. */
async function htmlNoticesOf(tree: MarkdownNode): Promise<PageHtmlNotice[]> {
  const blocks = (tree.children ?? []).flatMap(htmlWrittenIn);
  const namesLanguage = blocks.some(({ text }) => text.includes(LANGUAGE_CLASS));
  const isHighlighted = namesLanguage ? await highlightedLanguages() : () => true;
  return blocks.flatMap((block) => noticesIn(block, isHighlighted));
}

/** Whether the build has a grammar for a language. Read on first use: the list is Shiki's, and few pages name one in HTML. */
async function highlightedLanguages(): Promise<(language: string) => boolean> {
  const [{ bundledLanguages }, { isSpecialLang }] = await Promise.all([import('shiki/langs'), import('shiki/core')]);
  return (language) => isSpecialLang(language) || language in bundledLanguages;
}

function htmlWrittenIn(block: MarkdownNode): WrittenHtml[] {
  const tags = [block, ...descendantsOf(block)].filter(({ type }) => type === 'html');
  if (tags.length === 0) {
    return [];
  }
  // Only the line breaks between its tags are kept: each tag keeps its line, and an `<svg>` still holds the next ones.
  const firstLine = tags[0].position?.start.line ?? 1;
  let line = firstLine;
  let text = '';
  for (const tag of tags) {
    text += '\n'.repeat(Math.max(0, (tag.position?.start.line ?? line) - line)) + (tag.value ?? '');
    line = tag.position?.end.line ?? line;
  }
  return [{ text, firstLine, blockType: block.type }];
}

/** One block of a page at a time, read as the build reads it: a tag left open in it may take in the blocks after it. */
function noticesIn(
  { text, firstLine, blockType }: WrittenHtml,
  isHighlighted: (language: string) => boolean
): PageHtmlNotice[] {
  const isSentence = blockType !== 'html';
  const element = BLOCK_ELEMENTS[blockType] ?? 'div';
  // On one line with the block, so every tag keeps its line; the space is what the build writes between two blocks.
  const [before, after] = isSentence ? [`<${element}>`, `</${element}> <p ${NEXT_BLOCK}></p>`] : ['', ''];
  const source = before + text;
  const fragment = parseFragment(source + after, { sourceCodeLocationInfo: true });
  const read: BlockRead = {
    source,
    from: before.length,
    isSentence,
    openPastBlock: new Set(isSentence ? openAround(fragment, NEXT_BLOCK) : []),
    lineAt: (within) => firstLine + (within ?? 1) - 1,
    isHighlighted
  };
  return writtenElements(fragment, read).flatMap((found) => elementNotices(found, read));
}

/** The block's own elements as written, each once: the parser opens a tag again in the next block as a second element. */
function writtenElements(
  parent: DefaultTreeAdapterTypes.ParentNode,
  read: BlockRead,
  inSvg = false,
  seen = new Set<number>()
): WrittenElement[] {
  return elementsOf(parent).flatMap((element) => {
    const start = startOf(element);
    const isOwn = start >= read.from && start < read.source.length && !seen.has(start);
    seen.add(start);
    const own = isOwn ? [{ element, parentTag: 'tagName' in parent ? parent.tagName : undefined, inSvg }] : [];
    // What a script or a head tag holds is left out with it.
    const isPassedOver = isOwn && isLeftOut(element, inSvg);
    const inside = isPassedOver ? [] : writtenElements(element, read, inSvg || element.tagName === 'svg', seen);
    return [...own, ...inside];
  });
}

/** A script and a `<base>`, and a head tag unless React leaves it in place: an SVG's `<title>`, or one with `itemprop`. */
function isLeftOut({ tagName, attrs }: DefaultTreeAdapterTypes.Element, inSvg: boolean): boolean {
  if (tagName === 'script' || tagName === 'base') {
    return true;
  }
  const staysInPlace = (inSvg && tagName === 'title') || attrs.some(({ name }) => name === 'itemprop');
  return HEAD_TAGS.has(tagName) && !staysInPlace;
}

function elementNotices({ element, parentTag, inSvg }: WrittenElement, read: BlockRead): PageHtmlNotice[] {
  const { tagName, attrs, sourceCodeLocation: location } = element;
  const line = read.lineAt(location?.startLine);
  if (!isTagName(tagName)) {
    const written = read.source.slice(location?.startTag?.startOffset, location?.startTag?.endOffset);
    return [{ kind: 'notATag', line, text: written }];
  }
  if (tagName === 'script') {
    return [{ kind: 'script', line, loadsFile: attrs.some(({ name }) => name === 'src') }];
  }
  if (isLeftOut(element, inSvg)) {
    return [{ kind: 'headTag', line, tag: tagName }];
  }
  return [...openNotices(element, inSvg, read), ...attributeNotices(element, parentTag, read)];
}

const isTagName = (name: string): boolean => [...name].every((character) => TAG_NAME_CHARACTERS.includes(character));

function openNotices(element: DefaultTreeAdapterTypes.Element, inSvg: boolean, read: BlockRead): PageHtmlNotice[] {
  const takes = read.openPastBlock.has(startOf(element)) ? 'page' : 'paragraph';
  const isSlip = takes === 'page' || !END_TAG_OPTIONAL.has(element.tagName);
  if (!read.isSentence || !isSlip || !isLeftOpen(element, read.source, inSvg)) {
    return [];
  }
  const line = read.lineAt(element.sourceCodeLocation?.startLine);
  return [{ kind: 'notClosed', line, tag: element.tagName, takes }];
}

function attributeNotices(
  element: DefaultTreeAdapterTypes.Element,
  parentTag: string | undefined,
  read: BlockRead
): PageHtmlNotice[] {
  // The highlighter reads the language of a `<code>` that a `<pre>` holds, and of no other.
  const isCodeBlock = element.tagName === 'code' && parentTag === 'pre';
  return element.attrs.flatMap(({ name, value }): PageHtmlNotice[] => {
    const line = read.lineAt(element.sourceCodeLocation?.attrs?.[name]?.startLine);
    if (isEventAttribute(name)) {
      return [{ kind: 'eventAttribute', line, attribute: name }];
    }
    if (name === 'style' && !isCss(value)) {
      return [{ kind: 'invalidStyle', line, style: value }];
    }
    if (name === 'class' && isCodeBlock) {
      return unknownLanguages(value, read).map((language) => ({ kind: 'unknownLanguage', line, language }));
    }
    // A browser reads such an address from the page's own, which changes with a `/` at its end.
    if (FILE_ATTRIBUTES.has(name) && located(value.trim())?.from === 'page') {
      return [{ kind: 'relativeAddress', line, attribute: name, address: value.trim() }];
    }
    return [];
  });
}

/** The languages a code block's classes name that the build would stop over, having no grammar for them. */
function unknownLanguages(classes: string, read: BlockRead): string[] {
  return wordsOf(classes)
    .filter((name) => name.startsWith(LANGUAGE_CLASS))
    .map((name) => name.slice(LANGUAGE_CLASS.length))
    .filter((language) => !read.isHighlighted(language));
}

const wordsOf = (text: string): string[] =>
  text
    .replaceAll('\n', ' ')
    .replaceAll('\t', ' ')
    .split(' ')
    .filter((word) => word !== '');

const elementsOf = (parent: DefaultTreeAdapterTypes.ParentNode): DefaultTreeAdapterTypes.Element[] =>
  parent.childNodes.filter((node) => defaultTreeAdapter.isElementNode(node));

const startOf = (element: DefaultTreeAdapterTypes.Element): number => element.sourceCodeLocation?.startOffset ?? -1;

/** Where each tag starts that the element marked `attribute` ends up inside: one still open, or one opened again for it. */
function openAround(parent: DefaultTreeAdapterTypes.ParentNode, attribute: string, above: number[] = []): number[] {
  for (const element of elementsOf(parent)) {
    if (element.attrs.some(({ name }) => name === attribute)) {
      return above;
    }
    // What a `<template>` holds is kept apart from its children.
    const inside = element.tagName === 'template' ? contentOf(element) : element;
    const found = openAround(inside, attribute, [...above, startOf(element)]);
    if (found.length > 0) {
      return found;
    }
  }
  return [];
}

const contentOf = (template: DefaultTreeAdapterTypes.Element): DefaultTreeAdapterTypes.ParentNode =>
  defaultTreeAdapter.getTemplateContent(template as DefaultTreeAdapterTypes.Template);

/** Whether a tag has no end tag where it needs one. In an SVG or in MathML, `/>` ends a tag and the parser ends the rest. */
function isLeftOpen(element: DefaultTreeAdapterTypes.Element, source: string, inSvg: boolean): boolean {
  const { tagName, namespaceURI, sourceCodeLocation: location } = element;
  if (location?.endTag !== undefined || VOID_TAGS.has(tagName)) {
    return false;
  }
  if (namespaceURI === html.NS.HTML) {
    return true;
  }
  const startTag = source.slice(location?.startTag?.startOffset, location?.startTag?.endOffset);
  return !inSvg && (tagName === 'svg' || tagName === 'math') && !startTag.endsWith('/>');
}

/** As MDX reads the `style` of a tag in a `.md` page, by the same parser. */
function isCss(style: string): boolean {
  try {
    styleToJs(style, { reactCompat: true });
    return true;
  } catch {
    return false;
  }
}

const descendantsOf = (node: MarkdownNode): MarkdownNode[] =>
  (node.children ?? []).flatMap((child) => [child, ...descendantsOf(child)]);

async function parsedBody(
  contents: string,
  matter: string,
  fileName: FileName,
  label: string
): Promise<Result<MarkdownNode, string>> {
  // Blanked rather than cut, so every line keeps its number.
  const body = '\n'.repeat(matter.split('\n').length - 1) + contents.slice(matter.length);
  // On first use, as the schema is: most commands never read a page.
  const { remark } = await import('remark');
  const processor = fileName.hasExactExtension('.mdx') ? remark().use((await import('remark-mdx')).default) : remark();
  try {
    return ok(processor.parse(body) as MarkdownNode);
  } catch (error) {
    // Its message starts with the line and the column.
    return err(`${label} is not valid MDX: ${String(error).split('\n')[0]}`);
  }
}

function unreadIncludeAt(node: MarkdownNode): number | undefined {
  const { type, value = '' } = node;
  // A comment shows nothing.
  if (type !== 'html' || value.startsWith('<!--')) {
    return undefined;
  }
  // The tag may stand further down in a block of HTML.
  const before = /^(.*?)<include\b/s.exec(value)?.[1];
  return before === undefined ? undefined : lineOf(node) + before.split('\n').length - 1;
}

/** The first answer `find` has for a node, in the order of the text. */
function firstIn<T>(node: MarkdownNode, find: (node: MarkdownNode) => T | undefined): T | undefined {
  const found = find(node);
  if (found !== undefined) {
    return found;
  }
  for (const child of node.children ?? []) {
    const below = firstIn(child, find);
    if (below !== undefined) return below;
  }
  return undefined;
}

const lineOf = (node: MarkdownNode): number => node.position?.start.line ?? 0;

const filesIn = (tree: MarkdownNode): BodyFiles => ({ images: imagesIn(tree), includes: includesIn(tree) });

function includesIn(node: MarkdownNode): string[] {
  if (node.name !== 'include') {
    return (node.children ?? []).flatMap(includesIn);
  }
  // With `lang` the file is shown as code, and with `cwd` the path starts elsewhere. A `#` names a part of the file:
  // it is left on the path, which then matches no file.
  const isLeftOut = node.attributes?.some(({ name }) => name === 'cwd' || name === 'lang');
  const path = textOf(node).trim();
  return isLeftOut || path.length === 0 ? [] : [path];
}

const textOf = (node: MarkdownNode): string => node.value ?? (node.children ?? []).map(textOf).join('');

function imagesIn(tree: MarkdownNode): PageImage[] {
  // The template writes `![a][ref]` as `![a](url)` before the build imports it (remark-image-references.ts).
  const definitions = new Map<string, string>();
  const define = (node: MarkdownNode) => {
    // The first definition of a label wins, as CommonMark reads them.
    if (node.type === 'definition' && node.identifier !== undefined && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url ?? '');
    }
    node.children?.forEach(define);
  };
  define(tree);

  const images: PageImage[] = [];
  const visit = (node: MarkdownNode) => {
    const url = addressOf(node, definitions);
    const image = url !== undefined ? located(url) : null;
    if (image !== null) {
      images.push({ ...image, line: lineOf(node) });
    }
    node.children?.forEach(visit);
  };
  visit(tree);
  return images;
}

function addressOf(node: MarkdownNode, definitions: Map<string, string>): string | undefined {
  switch (node.type) {
    case 'image':
      return node.url;
    case 'imageReference':
      return definitions.get(node.identifier ?? '');
    // remark-jsx-images.ts imports these too.
    case 'mdxJsxFlowElement':
    case 'mdxJsxTextElement': {
      const src = node.attributes?.find(({ type, name }) => type === 'mdxJsxAttribute' && name === 'src')?.value;
      // A browser drops the spaces around an `<img>`'s address; `remarkImage` keeps a Markdown image's.
      return node.name === 'img' && typeof src === 'string' ? src.trim() : undefined;
    }
    default:
      return undefined;
  }
}

function located(url: string): Omit<PageImage, 'line'> | null {
  const address = url.split(/[?#]/, 1)[0];
  if (address.length === 0 || address.endsWith('/') || NOT_A_FILE.test(address)) {
    return null;
  }
  const decoded = decodedAddress(address);
  return decoded.startsWith('/')
    ? { url, from: 'static', path: decoded.replace(/^\/+/, '') }
    : { url, from: 'page', path: decoded };
}

function decodedAddress(address: string): string {
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}
