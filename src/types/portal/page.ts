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

/** A page as the build parses it: its front matter held to the build's schema, and the images the build imports. */
export interface ParsedPage {
  frontMatter: Result<PageFrontMatter, string[]>;
  images: PageImage[];
}

/** A snippet as the build parses it into each page that includes it, holding its front matter to no schema. */
export interface ParsedSnippet {
  /** Why no page can include it. The build would name the page rather than the snippet. */
  errors: string[];
  images: PageImage[];
}

type SchemaIssue = NonNullable<ReturnType<typeof pageSchema.safeParse>['error']>['issues'][number];

const EXPECTED: Partial<Record<string, string>> = { string: 'text', boolean: 'true or false' };

interface MarkdownNode {
  type: string;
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
    return { frontMatter: err([parsed.error]), images: [] };
  }
  const body = await parsedBody(contents, parsed.value.matter, fileName, label);
  return {
    frontMatter: await checkedFrontMatter(parsed.value, label),
    images: body.map(imagesIn).unwrapOr([])
  };
}

export async function parseSnippet(contents: string, fileName: FileName, label: string): Promise<ParsedSnippet> {
  const parsed = parsedFrontMatter(contents, label);
  if (parsed.isErr()) {
    return { errors: [parsed.error], images: [] };
  }
  const body = await parsedBody(contents, parsed.value.matter, fileName, label);
  return body.isErr() ? { errors: [body.error], images: [] } : { errors: [], images: imagesIn(body.value) };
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
      images.push({ ...image, line: node.position?.start.line ?? 0 });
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
