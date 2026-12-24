import { frontmatter } from 'fumadocs-core/content/md/frontmatter';
import type { pageSchema } from 'fumadocs-core/source/schema';
import { err, ok, Result } from 'neverthrow';
import { defaultTreeAdapter, DefaultTreeAdapterTypes, parseFragment } from 'parse5';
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

/** HTML in a `.md` page that the build leaves out of the page, or reads another way than its author meant. */
export type PageHtmlNotice =
  // `loadsFile` for one with a `src`, a script file already, which `portal.scripts` loads instead.
  | { kind: 'script'; line: number; loadsFile: boolean }
  | { kind: 'headTag'; line: number; tag: string }
  | { kind: 'eventAttribute'; line: number; attribute: string }
  | { kind: 'notClosed'; line: number; tag: string };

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

// Each takes what follows as its own text until its end tag, so one named in a sentence holds the rest of it.
const TEXT_TAGS = new Set(['style', 'textarea', 'iframe', 'noscript', 'xmp', 'noembed', 'noframes']);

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
    // An `.mdx` tree holds no `html` node.
    htmlNotices: body.map((tree) => (tree.children ?? []).flatMap(htmlNoticesIn)).unwrapOr([])
  };
}

export async function parseSnippet(contents: string, fileName: FileName, label: string): Promise<ParsedSnippet> {
  const parsed = parsedFrontMatter(contents, label);
  if (parsed.isErr()) {
    return { hasTitle: false, body: err(parsed.error) };
  }
  const { matter, data } = parsed.value;
  const tree = await parsedBody(contents, matter, fileName, label);
  return {
    hasTitle: isJsonObject(data) && data.title !== undefined,
    body: tree.andThen((body) => includableFiles(body, label))
  };
}

function includableFiles(body: MarkdownNode, label: string): Result<BodyFiles, string> {
  // Only a `.md` file has any, as MDX reads tags as components.
  const line = firstIn(body, (node) => (node.type === 'html' ? lineOf(node) : undefined));
  return line === undefined
    ? ok(filesIn(body))
    : err(
        `${label} has HTML on line ${line}, which a page can't include from a .md file. Rename the file to ` +
          `.mdx, close empty tags as in <br />, and write comments as {/* … */}.`
      );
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

/** One block of a page at a time, as an unclosed tag reaches no further in the build either. */
function htmlNoticesIn(block: MarkdownNode): PageHtmlNotice[] {
  const tags = [block, ...descendantsOf(block)].filter(({ type }) => type === 'html');
  if (tags.length === 0) {
    return [];
  }
  // Only the line breaks between its tags are kept: each tag keeps its line, and an `<svg>` still holds the next ones.
  const firstLine = tags[0].position?.start.line ?? 1;
  let line = firstLine;
  let written = '';
  for (const tag of tags) {
    written += '\n'.repeat(Math.max(0, (tag.position?.start.line ?? line) - line)) + (tag.value ?? '');
    line = tag.position?.end.line ?? line;
  }
  const lineAt = (within: number | undefined) => firstLine + (within ?? 1) - 1;

  const notices: PageHtmlNotice[] = [];
  const visit = (parent: DefaultTreeAdapterTypes.ParentNode, inSvg: boolean): void => {
    for (const element of parent.childNodes.filter((node) => defaultTreeAdapter.isElementNode(node))) {
      const { tagName, attrs, sourceCodeLocation: location } = element;
      const staysInPlace = (inSvg && tagName === 'title') || attrs.some(({ name }) => name === 'itemprop');
      if (tagName === 'script') {
        const loadsFile = attrs.some(({ name }) => name === 'src');
        notices.push({ kind: 'script', line: lineAt(location?.startLine), loadsFile });
      } else if (tagName === 'base' || (HEAD_TAGS.has(tagName) && !staysInPlace)) {
        notices.push({ kind: 'headTag', line: lineAt(location?.startLine), tag: tagName });
      } else {
        // A flow of HTML may close its tag in a later block; a sentence cannot.
        if (block.type !== 'html' && TEXT_TAGS.has(tagName) && location?.endTag === undefined) {
          notices.push({ kind: 'notClosed', line: lineAt(location?.startLine), tag: tagName });
        }
        for (const { name } of attrs.filter((attribute) => isEventAttribute(attribute.name))) {
          notices.push({ kind: 'eventAttribute', line: lineAt(location?.attrs?.[name]?.startLine), attribute: name });
        }
        visit(element, inSvg || tagName === 'svg');
      }
    }
  };
  visit(parseFragment(written, { sourceCodeLocationInfo: true }), false);
  return notices;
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
