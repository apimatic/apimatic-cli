import { err, ok, Result } from 'neverthrow';
import {
  defaultTreeAdapter,
  DefaultTreeAdapterMap,
  DefaultTreeAdapterTypes,
  foreignContent,
  html,
  Parser,
  serialize,
  Token,
  TreeAdapter
} from 'parse5';
import { AtRule, CssSyntaxError, parse as parseCss, Root } from 'postcss';
import { withoutTrailing } from '../../utils/string-utils.js';
import { SiteAddress } from './config/site-address.js';
import { withoutSitePath } from './portal-addresses.js';

const PAGE_TAGS = ['html', 'head', 'body', 'meta', 'title', 'base'] as const;

/** A tag of a whole page, which a header or footer file, being a piece of one, may not hold. */
export type PageTag = (typeof PAGE_TAGS)[number];

/** Something in a header or footer file that fails the build, with the line it is written on. */
export type HtmlProblem =
  | { kind: 'script'; line: number }
  | { kind: 'eventAttribute'; line: number; attribute: string }
  | { kind: 'srcdoc'; line: number }
  | { kind: 'javascriptAddress'; line: number; attribute: string }
  | { kind: 'pageTag'; line: number; tag: PageTag }
  | { kind: 'plaintext'; line: number }
  // `reason` is postcss's, such as 'Missed semicolon'.
  | { kind: 'unreadableCss'; line: number; reason: string }
  | { kind: 'relativeAddress'; line: number; address: string };

/** Something a header or footer file is shown without, or holds to no effect, with its line. */
export type HtmlWarning =
  | { kind: 'linkDropped'; line: number }
  | { kind: 'importDropped'; line: number }
  // `selector` holds the rule's selectors that start at the page alone: a pasted reset lists dozens of others.
  | { kind: 'pageSelector'; line: number; selector: string }
  // A link written with the path the portal is served under, which the build adds again; `fix` is the link without it.
  | { kind: 'pathInLink'; line: number; address: string; path: string; fix: string };

/** An address into the portal, as written, before the path the portal is served under is added. */
export interface WrittenAddress {
  line: number;
  address: string;
}

export interface ShownHtml {
  // Written back out, so a tag, `<style>` or comment left open cannot swallow the page after it.
  html: string;
  warnings: HtmlWarning[];
  /** Each `@font-face` of its `<style>` blocks, for the page to declare: one in a shadow root loads in WebKit alone. */
  fontFaces: string[];
}

/** A header or footer file as read: how the portal shows it, or every problem that keeps it from showing it. */
export interface ParsedHtml {
  shown: Result<ShownHtml, HtmlProblem[]>;
  /** Images and the like, to be looked up in `static/` whether or not it has problems. */
  files: WrittenAddress[];
}

/** Whether a browser goes to an address, as for a link or a form, or loads it, as for an image. */
type AddressRole = 'destination' | 'file';

interface FoundAddress {
  address: string;
  at: number;
  role: AddressRole;
}

// Writes the tree out as if it held no `<link>`, in a `<template>` as well.
const WITHOUT_LINKS: TreeAdapter<DefaultTreeAdapterMap> = {
  ...defaultTreeAdapter,
  getChildNodes: (node) =>
    defaultTreeAdapter
      .getChildNodes(node)
      .filter((child) => !(defaultTreeAdapter.isElementNode(child) && child.tagName === 'link'))
};

// On any tag; in the tree, parse5 has made `xlink:href` an `href` with a prefix.
const ADDRESS_ROLES = new Map<string, AddressRole>([
  ['href', 'destination'],
  ['xlink:href', 'destination'],
  ['action', 'destination'],
  ['formaction', 'destination'],
  ['src', 'file'],
  ['poster', 'file']
]);

// Left out or refused, so their addresses are not spoken of.
const UNSHOWN_TAGS = new Set(['link', 'base', 'script']);

const CSS_URL_START = 'url(';

// A selector that starts at the page: nothing in a shadow root is the page's `html`, its `body` or its root.
const PAGE_SELECTORS = ['html', 'body', ':root'];

/** A start tag as it was written, before the parser drops or adjusts it, each attribute with its own line. */
interface WrittenTag {
  name: string;
  line: number;
  // Not so for a tag read as SVG or MathML, where a name is that language's own: SVG has a `<title>`.
  isHtml: boolean;
  attributes: { name: string; value: string; line: number }[];
}

/** parse5's parser, keeping each start tag: a `<body>` in a fragment leaves no trace in the tree, and no error. */
class StartTagRecorder extends Parser<DefaultTreeAdapterMap> {
  public readonly written: WrittenTag[] = [];

  public override onStartTag(token: Token.TagToken): void {
    // Asked before the tag is read, as parse5 does: a `<body>` in an `<svg>` ends it, and is read as HTML.
    const isHtml = !this.shouldProcessStartTagTokenInForeignContent(token) || foreignContent.causesExit(token);
    this.written.push(writtenTag(token, isHtml));
    super.onStartTag(token);
  }
}

/** Reads a header or footer file as the portal shows it, with its addresses into the portal under `site`'s path. */
export function parseCustomHtml(contents: string, site: SiteAddress | null): ParsedHtml {
  // In a `div`, as the mode wrapper holds it in the shadow root, so a stray `</div>` is dropped rather than closing it.
  const wrapper = defaultTreeAdapter.createElement('div', html.NS.HTML, []);
  // `new this` in parse5 makes the parser one of ours.
  const parser = StartTagRecorder.getFragmentParser<DefaultTreeAdapterMap>(wrapper, {
    sourceCodeLocationInfo: true
  }) as StartTagRecorder;
  parser.tokenizer.write(contents, true);
  const fragment = parser.getFragment();
  const nodes = descendantsOf(fragment);
  const styles = nodes.filter(isStyleText).map((text) => readStyle(text, site));
  const addresses = parser.written
    .filter(({ name }) => !UNSHOWN_TAGS.has(name))
    .flatMap(({ name, attributes }) =>
      attributes.flatMap((attribute) =>
        addressesIn(name, attribute.name, attribute.value).map((found) => ({
          ...found,
          line: attribute.line + linesBefore(attribute.value, found.at)
        }))
      )
    );
  const inPortal = (role: AddressRole): WrittenAddress[] =>
    addresses
      .filter((found) => found.role === role && isPortalPath(found.address))
      .map(({ line, address }) => ({ line, address: asRead(address) }));
  const files = [...inPortal('file'), ...styles.flatMap((style) => style.files)];
  files.sort(byLine);
  const problems = [
    ...parser.written.flatMap(problemsIn),
    ...addresses
      .filter(({ address }) => isRelativeAddress(address))
      .map(({ line, address }): HtmlProblem => ({ kind: 'relativeAddress', line, address: asRead(address) })),
    ...styles.flatMap((style) => style.problems)
  ];
  if (problems.length > 0) {
    problems.sort(byLine);
    return { shown: err(problems), files };
  }
  for (const { text, css } of styles) {
    text.value = css;
  }
  if (site !== null) {
    for (const element of nodes.filter((node) => defaultTreeAdapter.isElementNode(node))) {
      for (const attribute of element.attrs) {
        attribute.value = underPath(
          attribute.value,
          addressesIn(element.tagName, attribute.name, attribute.value),
          site
        );
      }
    }
  }
  const warnings = [
    ...parser.written
      .filter(({ name }) => name === 'link')
      .map(({ line }): HtmlWarning => ({ kind: 'linkDropped', line })),
    ...styles.flatMap((style) => style.warnings),
    // Where a link leads is the customer's to check; the path is the portal's, and written in it is there twice.
    ...inPortal('destination').flatMap(({ line, address }): HtmlWarning[] => {
      const written = withoutSitePath(address, site);
      return written === null ? [] : [{ kind: 'pathInLink', line, address, ...written }];
    })
  ];
  warnings.sort(byLine);
  const shown = {
    html: serialize(fragment, { treeAdapter: WITHOUT_LINKS }),
    warnings,
    fontFaces: styles.flatMap((style) => style.fontFaces)
  };
  return { shown: ok(shown), files };
}

const byLine = (left: { line: number }, right: { line: number }): number => left.line - right.line;

function addressRole(tag: string, attribute: string): AddressRole | null {
  // An `<iframe>` shows a page, as a link goes to one.
  if (tag === 'iframe' && attribute === 'src') {
    return 'destination';
  }
  // On any other tag `data` is the element's own to read, as on a custom one.
  if (attribute === 'data') {
    return tag === 'object' ? 'file' : null;
  }
  return ADDRESS_ROLES.get(attribute) ?? null;
}

function addressesIn(tag: string, attribute: string, value: string): FoundAddress[] {
  const role = addressRole(tag, attribute);
  if (role !== null) {
    return [{ address: value, at: 0, role }];
  }
  if (attribute === 'srcset') {
    return srcsetAddresses(value);
  }
  return attribute === 'style' ? cssAddresses(value) : [];
}

/** Each candidate's address, as the HTML standard splits a `srcset`: a `data:` address may hold a comma. */
function srcsetAddresses(value: string): FoundAddress[] {
  const found: FoundAddress[] = [];
  let at = 0;
  while (at < value.length) {
    at = endOfRun(value, at, (character) => isSpace(character) || character === ',');
    const candidateEnd = endOfRun(value, at, (character) => !isSpace(character));
    const candidate = value.slice(at, candidateEnd);
    if (candidate === '') {
      break;
    }
    const address = withoutTrailing(candidate, ',');
    found.push({ address, at, role: 'file' });
    // Its descriptors, such as `2x`, run to the next comma, unless the address ended with one.
    const next = address === candidate ? value.indexOf(',', at + candidate.length) : at + candidate.length - 1;
    at = next === -1 ? value.length : next + 1;
  }
  return found;
}

/** Each `url()` as CSS writes one: in double quotes, in single quotes, or bare. An empty one holds no address. */
function cssAddresses(css: string): FoundAddress[] {
  const found: FoundAddress[] = [];
  let at = 0;
  while (at < css.length) {
    if (!startsWithIgnoringCase(css, CSS_URL_START, at)) {
      at += 1;
      continue;
    }
    const url = cssUrlAt(css, at + CSS_URL_START.length);
    if (url.closed && url.address !== '') {
      found.push({ address: url.address, at: url.at, role: 'file' });
    }
    at = url.next;
  }
  return found;
}

/**
 * What follows a `url(` whose address would start at `start`: the address, whether a `)` closes it, and where the
 * search for the next one goes on. A bare one left open is passed over, but for a `url(` that ends where it does:
 * one further in would run to the same end. So a long run of them is read once, not once for each.
 */
function cssUrlAt(css: string, start: number): { address: string; at: number; closed: boolean; next: number } {
  const at = endOfRun(css, start, isSpace);
  const quote = css.charAt(at);
  if (quote === '"' || quote === "'") {
    const end = css.indexOf(quote, at + 1);
    const close = end === -1 ? -1 : endOfRun(css, end + 1, isSpace);
    const closed = close !== -1 && css.charAt(close) === ')';
    return { address: closed ? css.slice(at + 1, end) : '', at: at + 1, closed, next: closed ? close + 1 : start };
  }
  const end = endOfRun(css, at, (character) => !isSpace(character) && !`"')`.includes(character));
  const close = endOfRun(css, end, isSpace);
  const closed = css.charAt(close) === ')';
  const next = closed ? close + 1 : Math.max(start, end - CSS_URL_START.length);
  return { address: css.slice(at, end), at, closed, next };
}

/** Where the run of characters that `isInRun` answers true for ends, from `start`. */
function endOfRun(text: string, start: number, isInRun: (character: string) => boolean): number {
  let end = start;
  while (end < text.length && isInRun(text[end])) {
    end += 1;
  }
  return end;
}

function underPath(value: string, found: FoundAddress[], site: SiteAddress): string {
  return found
    .filter(({ address }) => isPortalPath(address))
    .reverse()
    .reduce(
      (text, { address, at }) =>
        `${text.slice(0, at)}${site.pathOf(asRead(address))}${text.slice(at + address.length)}`,
      value
    );
}

const linesBefore = (text: string, at: number): number => text.slice(0, at).split('\n').length - 1;

// Every token has a location, as the parse asks for them; the types allow none for parses that do not.
function writtenTag({ tagName, attrs, location }: Token.TagToken, isHtml: boolean): WrittenTag {
  const line = location?.startLine ?? 1;
  return {
    name: tagName,
    line,
    isHtml,
    attributes: attrs.map(({ name, value }) => ({ name, value, line: location?.attrs?.[name]?.startLine ?? line }))
  };
}

// Read from the tag as written, in any namespace: a `<script>` inside an inline `<svg>` runs as well.
function problemsIn({ name, line, isHtml, attributes }: WrittenTag): HtmlProblem[] {
  const problems: HtmlProblem[] = [];
  if (name === 'script') {
    problems.push({ kind: 'script', line });
  }
  const tag = PAGE_TAGS.find((pageTag) => pageTag === name);
  if (tag !== undefined && isHtml) {
    problems.push({ kind: 'pageTag', line, tag });
  }
  if (name === 'plaintext') {
    problems.push({ kind: 'plaintext', line });
  }
  for (const attribute of attributes) {
    if (isEventAttribute(attribute.name)) {
      problems.push({ kind: 'eventAttribute', line: attribute.line, attribute: attribute.name });
    } else if (attribute.name === 'srcdoc') {
      problems.push({ kind: 'srcdoc', line: attribute.line });
    } else if (
      addressRole(name, attribute.name) !== null &&
      asRead(attribute.value).toLowerCase().startsWith('javascript:')
    ) {
      problems.push({ kind: 'javascriptAddress', line: attribute.line, attribute: attribute.name });
    }
  }
  return problems;
}

function descendantsOf(node: DefaultTreeAdapterTypes.Node): DefaultTreeAdapterTypes.Node[] {
  if (!('childNodes' in node)) {
    return [];
  }
  // parse5 gives only an HTML `<template>` content of its own.
  const children = 'content' in node ? node.content.childNodes : node.childNodes;
  return children.flatMap((child) => [child, ...descendantsOf(child)]);
}

const isStyleText = (node: DefaultTreeAdapterTypes.Node): node is DefaultTreeAdapterTypes.TextNode =>
  defaultTreeAdapter.isTextNode(node) &&
  node.parentNode !== null &&
  defaultTreeAdapter.isElementNode(node.parentNode) &&
  node.parentNode.tagName === 'style';

// Anything but a syntax error is a fault of ours, not of the customer's CSS.
const readCss = Result.fromThrowable(parseCss, (error): CssSyntaxError => {
  if (error instanceof CssSyntaxError) {
    return error;
  }
  throw error;
});

// `<!--` and `-->` around a block once hid it from browsers without `<style>`; CSS reads past them, postcss does not.
function withoutHidingMarks(css: string): string {
  const opened = css.trimStart().startsWith('<!--') ? css.replace('<!--', '') : css;
  return opened.trimEnd().endsWith('-->') ? opened.slice(0, opened.lastIndexOf('-->')) : opened;
}

interface ReadStyle {
  text: DefaultTreeAdapterTypes.TextNode;
  css: string;
  problems: HtmlProblem[];
  warnings: HtmlWarning[];
  files: WrittenAddress[];
  fontFaces: string[];
}

function readStyle(text: DefaultTreeAdapterTypes.TextNode, site: SiteAddress | null): ReadStyle {
  // postcss counts lines from the start of the block; the customer counts them from the start of the file.
  const lineInFile = (line = 1): number => (text.sourceCodeLocation?.startLine ?? 1) + line - 1;
  const problems: HtmlProblem[] = [];
  const warnings: HtmlWarning[] = [];
  const files: WrittenAddress[] = [];
  const read = readCss(withoutHidingMarks(text.value));
  if (read.isErr()) {
    problems.push({ kind: 'unreadableCss', line: lineInFile(read.error.line), reason: read.error.reason });
    return { text, css: text.value, problems, warnings, files, fontFaces: [] };
  }
  const root = read.value;
  const fontFaceRules = atRulesNamed(root, 'font-face');
  // Taken as written, before the path goes in: Vite puts it on a `static/` file in the page's stylesheet.
  const fontFaces = fontFaceRules.map(String);
  root.walkDecls((declaration) => {
    const found = cssAddresses(declaration.value);
    for (const { address, at } of found) {
      const line = lineInFile(declaration.source?.start?.line) + linesBefore(declaration.value, at);
      if (isRelativeAddress(address)) {
        problems.push({ kind: 'relativeAddress', line, address: asRead(address) });
      } else if (isPortalPath(address)) {
        files.push({ line, address: asRead(address) });
      }
    }
    const shown = site === null ? declaration.value : underPath(declaration.value, found, site);
    if (shown !== declaration.value) {
      declaration.value = shown;
    }
  });
  for (const rule of atRulesNamed(root, 'import')) {
    warnings.push({ kind: 'importDropped', line: lineInFile(rule.source?.start?.line) });
    rule.remove();
  }
  // Left as written: the customer's CSS is theirs to aim, and the warning says where the rule does nothing.
  root.walkRules((rule) => {
    const atThePage = rule.selectors.filter(startsAtPage);
    if (atThePage.length > 0) {
      warnings.push({
        kind: 'pageSelector',
        line: lineInFile(rule.source?.start?.line),
        selector: atThePage.join(', ')
      });
    }
  });
  for (const rule of fontFaceRules) {
    rule.remove();
  }
  return { text, css: root.toString(), problems, warnings, files, fontFaces };
}

/** The at-rules of this name, written in any case, as a browser reads them. */
function atRulesNamed(root: Root, name: string): AtRule[] {
  const rules: AtRule[] = [];
  root.walkAtRules((rule) => {
    if (rule.name.toLowerCase() === name) {
      rules.push(rule);
    }
  });
  return rules;
}

/** Whether a selector starts with a name of the page that ends there: `html.dark` does, and `html-card` does not. */
function startsAtPage(selector: string): boolean {
  return PAGE_SELECTORS.some((name) => {
    const next = selector.charAt(name.length);
    return startsWithIgnoringCase(selector, name) && !isLetter(next) && !isDigit(next) && next !== '_' && next !== '-';
  });
}

// A handler is `on` and letters alone, so a custom element's `only-icons` is not taken for one.
const isEventAttribute = (name: string): boolean =>
  name.length > 'on'.length && name.startsWith('on') && [...name.slice('on'.length)].every(isLowerCaseLetter);

/** Whether `text` has `start`, itself in lower case, at `at`, written in any case. */
const startsWithIgnoringCase = (text: string, start: string, at = 0): boolean =>
  text.slice(at, at + start.length).toLowerCase() === start;

const isLowerCaseLetter = (character: string): boolean => character >= 'a' && character <= 'z';

const isLetter = (character: string): boolean => isLowerCaseLetter(character) || (character >= 'A' && character <= 'Z');

const isDigit = (character: string): boolean => character >= '0' && character <= '9';

/** White space as JavaScript reads it, a line break included: what `trim()` takes from the ends of a text. */
const isSpace = (character: string): boolean => character !== '' && character.trim() === '';

/** An address as a browser reads it: tabs and line breaks dropped, then spaces and control characters around it. */
function asRead(value: string): string {
  const address = value.replaceAll('\t', '').replaceAll('\n', '').replaceAll('\r', '');
  let [start, end] = [0, address.length];
  while (start < end && address[start] <= ' ') {
    start += 1;
  }
  while (end > start && address[end - 1] <= ' ') {
    end -= 1;
  }
  return address.slice(start, end);
}

// One leading slash; a browser reads `\` as `/` in a web address, and two as the start of another host's.
const isPortalPath = (value: string): boolean => {
  const address = asRead(value);
  return isSlash(address.charAt(0)) && !isSlash(address.charAt(1));
};

const isSlash = (character: string): boolean => character === '/' || character === '\\';

// Empty, `#…` and `?…` are this page by design, and a scheme or a leading slash reads the same from every page.
const isRelativeAddress = (value: string): boolean => {
  const address = asRead(value);
  const first = address.charAt(0);
  return address !== '' && !isSlash(first) && first !== '#' && first !== '?' && !hasScheme(address);
};

/** Whether an address starts with a scheme, as `https:` is: a letter, then letters, digits, `+`, `.` or `-`. */
function hasScheme(address: string): boolean {
  const colon = address.indexOf(':');
  const isSchemeCharacter = (character: string) =>
    isLetter(character) || isDigit(character) || '+.-'.includes(character);
  return colon > 0 && isLetter(address.charAt(0)) && [...address.slice(1, colon)].every(isSchemeCharacter);
}
