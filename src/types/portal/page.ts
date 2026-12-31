import { frontmatter } from 'fumadocs-core/content/md/frontmatter';
import type { pageSchema } from 'fumadocs-core/source/schema';
import { err, ok, Result } from 'neverthrow';
import { errorMessage } from '../../utils/error-utils.js';
import { isJsonObject } from '../../utils/json-utils.js';
import { FileName } from '../file/fileName.js';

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

/** Where the portal fails: the preview fails wherever the build does, and both may only on a newer Node.js. */
export type PortalFailure = 'build' | 'preview' | 'newerNode';

/** An image with a `%` that the build or the preview can't read. */
export interface PercentImage {
  address: string;
  line: number;
  failsIn: PortalFailure;
  /** Whether the `%` is in the path of its file, rather than an escape the address gets wrong. */
  isInPath: boolean;
}

/** An `<include>`, with its path as written: a `#` in it starts the name of a section, or is part of the file's. */
export interface PageInclude {
  path: string;
  /** Where the path starts: beside the file that holds the tag, or with `cwd` at the source directory. */
  from: 'file' | 'source';
  /** With `lang` the file is shown as code, whatever it is. */
  isCode: boolean;
}

/** What the build takes in for a body. */
export interface BodyFiles {
  images: PageImage[];
  percentImages: PercentImage[];
  includes: PageInclude[];
}

const NO_FILES: BodyFiles = { images: [], percentImages: [], includes: [] };

/** A page as the build parses it, its front matter held to the build's schema. */
export interface ParsedPage extends BodyFiles {
  frontMatter: Result<PageFrontMatter, string[]>;
  /** The line of the first `<include>` in a `.md` page. Only MDX reads one, so its path is shown as text. */
  unreadInclude: number | undefined;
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
  position?: { start: { line: number } };
  children?: MarkdownNode[];
}

// A scheme, a drive letter or a network path: none of them names a file the build imports.
const NOT_A_FILE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

/** Parsed once, as the build parses it, `.mdx` as MDX; a body that does not parse is the build's to report. */
export async function parsePage(contents: string, fileName: FileName, label: string): Promise<ParsedPage> {
  const parsed = parsedFrontMatter(contents, label);
  if (parsed.isErr()) {
    return { frontMatter: err([parsed.error]), ...NO_FILES, unreadInclude: undefined };
  }
  const body = await parsedBody(contents, parsed.value.matter, fileName, label);
  return {
    frontMatter: await checkedFrontMatter(parsed.value, label),
    ...body.map(filesIn).unwrapOr(NO_FILES),
    unreadInclude: body.map((tree) => firstIn(tree, unreadIncludeAt)).unwrapOr(undefined)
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

function filesIn(tree: MarkdownNode): BodyFiles {
  const files: BodyFiles = { images: [], percentImages: [], includes: includesIn(tree) };
  for (const { address, line, isTag } of writtenImages(tree)) {
    const image = located(address);
    if (image !== null) {
      files.images.push({ ...image, line });
    }
    const isInPath = image?.path.includes('%') === true;
    // `remarkImage` decodes each address but a `data:` one, remote ones too. An `<img>` is not its to read.
    const isUndecodable = !isTag && !address.startsWith('data:') && decoded(address) === undefined;
    if (isInPath || isUndecodable) {
      files.percentImages.push({ address, line, isInPath, failsIn: isUndecodable ? 'build' : 'preview' });
    }
  }
  return files;
}

function includesIn(node: MarkdownNode): PageInclude[] {
  if (node.name !== 'include') {
    return (node.children ?? []).flatMap(includesIn);
  }
  // `remarkInclude` passes over an attribute given as an expression, such as `cwd={true}`.
  const has = (attribute: string) =>
    node.attributes?.some(({ name, value }) => name === attribute && (value == null || typeof value === 'string')) ===
    true;
  const path = textOf(node).trim();
  return path.length === 0 ? [] : [{ path, from: has('cwd') ? 'source' : 'file', isCode: has('lang') }];
}

const textOf = (node: MarkdownNode): string => node.value ?? (node.children ?? []).map(textOf).join('');

/** Every image with an address, a tag's `src` among them, in the order of the text. */
function writtenImages(tree: MarkdownNode): { address: string; line: number; isTag: boolean }[] {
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

  const images: { address: string; line: number; isTag: boolean }[] = [];
  const visit = (node: MarkdownNode) => {
    const address = addressOf(node, definitions);
    if (address !== undefined) {
      images.push({ address, line: lineOf(node), isTag: node.name === 'img' });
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
  const path = decoded(address) ?? address;
  return path.startsWith('/') ? { url, from: 'static', path: path.replace(/^\/+/, '') } : { url, from: 'page', path };
}

/** Undefined for an address with a `%` that starts no escape, or one that is not UTF-8, such as `%E9`. */
function decoded(address: string): string | undefined {
  try {
    return decodeURI(address);
  } catch {
    return undefined;
  }
}
