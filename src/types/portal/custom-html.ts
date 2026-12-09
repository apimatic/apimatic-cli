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

// parse5 makes no element of these three in a piece of a page, and one of the other three.
const TRACELESS_PAGE_TAGS = ['html', 'head', 'body'] as const;
const PAGE_ELEMENTS = ['meta', 'title', 'base'] as const;

/** A tag of a whole page, which a header or footer file, being a piece of one, may not hold. */
export type PageTag = (typeof TRACELESS_PAGE_TAGS)[number] | (typeof PAGE_ELEMENTS)[number];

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

// On any tag. An SVG's `xlink:href` is an `href` in the tree, with a prefix.
const ADDRESS_ROLES = new Map<string, AddressRole>([
  ['href', 'destination'],
  ['action', 'destination'],
  ['formaction', 'destination'],
  ['src', 'file'],
  ['poster', 'file']
]);

// In a drawing, the `href` of these loads a file, as the `src` of an `<img>` does.
const SVG_FILE_TAGS = new Set(['image', 'use', 'feImage']);

// An animation in a drawing sets each of these values on its target, a link's `href` among them.
const SVG_ANIMATION_TAGS = new Set(['set', 'animate']);
const ANIMATED_VALUES = new Set(['to', 'from', 'by', 'values']);

// Left out or refused, so their addresses are not spoken of.
const UNSHOWN_TAGS = new Set(['link', 'base', 'script']);

const CSS_URL_START = 'url(';

// A selector that starts at the page: nothing in a shadow root is the page's `html`, its `body` or its root.
const PAGE_SELECTORS = ['html', 'body', ':root'];

const LETTERS = new Set('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ');
// What a CSS name goes on with: `html-card` and `body_x` are names of their own.
const NAME_CHARACTERS = new Set([...LETTERS, ...'0123456789_-']);
const SCHEME_CHARACTERS = new Set([...LETTERS, ...'0123456789+.-']);
const SLASHES = new Set('/\\');
// As CSS and HTML read it: a non-breaking space is part of an address.
const WHITE_SPACE = new Set(' \t\n\r\f');
const QUOTES = new Set(`"'`);
const BARE_URL_ENDS = new Set([...WHITE_SPACE, ...QUOTES, ')']);

/** An attribute of an element the portal shows: the tree's own, its name and line as written, and its addresses. */
interface ReadAttribute {
  element: DefaultTreeAdapterTypes.Element;
  attribute: Token.Attribute;
  written: string;
  line: number;
  addresses: FoundAddress[];
}

/** Reads a header or footer file as the portal shows it, with its addresses into the portal under `site`'s path. */
export function parseCustomHtml(contents: string, site: SiteAddress | null): ParsedHtml {
  const { fragment, tracelessPageTags } = parseFragment(contents);
  const nodes = descendantsOf(fragment);
  const elements = nodes
    .filter((node) => defaultTreeAdapter.isElementNode(node))
    .map((element) => ({ element, attributes: attributesOf(element) }));
  const attributes = elements.flatMap((each) => each.attributes);
  const styles = nodes.filter(isStyleText).map((text) => readStyle(text, site));
  const addresses = attributes.flatMap(({ attribute, line, addresses: found }) =>
    found.map((each) => ({ ...each, line: line + linesBefore(attribute.value, each.at) }))
  );
  const inPortal = (role: AddressRole): WrittenAddress[] =>
    addresses
      .filter((found) => found.role === role && isPortalPath(found.address))
      .map(({ line, address }) => ({ line, address: asRead(address) }));
  const files = [...inPortal('file'), ...styles.flatMap((style) => style.files)];
  files.sort(byLine);
  const problems = [
    ...tracelessPageTags,
    ...elements.flatMap((each) => [...tagProblems(each.element), ...each.attributes.flatMap(attributeProblems)]),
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
    for (const { attribute, addresses: found } of attributes) {
      attribute.value = underPath(attribute.value, found, site);
    }
  }
  const warnings = [
    ...elements
      .filter(({ element }) => element.tagName === 'link')
      .map(({ element }): HtmlWarning => ({ kind: 'linkDropped', line: lineOf(element) })),
    ...styles.flatMap((style) => style.warnings),
    // Where a link leads is the customer's to check; the path is the portal's, and written in it is there twice.
    ...inPortal('destination').flatMap(({ line, address }): HtmlWarning[] => {
      const written = site?.pathWrittenIn(address) ?? null;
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

/** The file as parse5 reads a piece of a page, and each `<html>`, `<head>` and `<body>` written in it. */
function parseFragment(contents: string): {
  fragment: DefaultTreeAdapterTypes.DocumentFragment;
  tracelessPageTags: HtmlProblem[];
} {
  const tracelessPageTags: HtmlProblem[] = [];
  class Recorder extends Parser<DefaultTreeAdapterMap> {
    public override onStartTag(token: Token.TagToken): void {
      const tag = TRACELESS_PAGE_TAGS.find((name) => name === token.tagName);
      // Asked before the tag is read, as parse5 does: an `<html>` inside an `<svg>` is a name of the drawing's own.
      const isHtml = !this.shouldProcessStartTagTokenInForeignContent(token) || foreignContent.causesExit(token);
      if (tag !== undefined && isHtml) {
        tracelessPageTags.push({ kind: 'pageTag', line: token.location?.startLine ?? 1, tag });
      }
      super.onStartTag(token);
    }
  }
  // In a `div`, as the mode wrapper holds it in the shadow root, so a stray `</div>` is dropped rather than closing it.
  const wrapper = defaultTreeAdapter.createElement('div', html.NS.HTML, []);
  const parser = Recorder.getFragmentParser<DefaultTreeAdapterMap>(wrapper, { sourceCodeLocationInfo: true });
  parser.tokenizer.write(contents, true);
  return { fragment: parser.getFragment(), tracelessPageTags };
}

const lineOf = (element: DefaultTreeAdapterTypes.Element): number => element.sourceCodeLocation?.startLine ?? 1;

function attributesOf(element: DefaultTreeAdapterTypes.Element): ReadAttribute[] {
  return element.attrs.map((attribute) => {
    const written = attribute.prefix ? `${attribute.prefix}:${attribute.name}` : attribute.name;
    return {
      element,
      attribute,
      written,
      // parse5 keeps each attribute's place under its name as the tokenizer read it, in lower case.
      line: element.sourceCodeLocation?.attrs?.[written.toLowerCase()]?.startLine ?? lineOf(element),
      addresses: UNSHOWN_TAGS.has(element.tagName) ? [] : addressesIn(element, attribute)
    };
  });
}

const byLine = (left: { line: number }, right: { line: number }): number => left.line - right.line;

function addressRole(
  { tagName, namespaceURI }: DefaultTreeAdapterTypes.Element,
  attribute: string
): AddressRole | null {
  // An `<iframe>` shows a page, as a link goes to one.
  if (tagName === 'iframe' && attribute === 'src') {
    return 'destination';
  }
  // On any other tag `data` is the element's own to read, as on a custom one.
  if (attribute === 'data') {
    return tagName === 'object' ? 'file' : null;
  }
  if (attribute === 'href' && namespaceURI === html.NS.SVG && SVG_FILE_TAGS.has(tagName)) {
    return 'file';
  }
  return ADDRESS_ROLES.get(attribute) ?? null;
}

function addressesIn(element: DefaultTreeAdapterTypes.Element, { name, value }: Token.Attribute): FoundAddress[] {
  const role = addressRole(element, name);
  if (role !== null) {
    return [{ address: value, at: 0, role }];
  }
  if (name === 'srcset') {
    return srcsetAddresses(value);
  }
  return name === 'style' ? cssAddresses(value) : [];
}

/** Each candidate's address, as the HTML standard splits a `srcset`: a `data:` address may hold a comma. */
function srcsetAddresses(value: string): FoundAddress[] {
  const found: FoundAddress[] = [];
  let at = 0;
  while (at < value.length) {
    at = endOfRun(value, at, (character) => isSpace(character) || character === ',');
    const end = endOfRun(value, at, (character) => !isSpace(character));
    const candidate = value.slice(at, end);
    if (candidate === '') {
      break;
    }
    found.push({ address: withoutTrailing(candidate, ','), at, role: 'file' });
    // Its descriptors, such as `2x`, run to the next comma, unless the candidate ended with one.
    const comma = candidate.endsWith(',') ? end - 1 : value.indexOf(',', end);
    at = comma === -1 ? value.length : comma + 1;
  }
  return found;
}

/** What a `url(` holds, and where the search for the next goes on: after one that is whole, inside one that is not. */
type CssUrl = { kind: 'address'; address: string; at: number; next: number } | { kind: 'none'; next: number };

/** Each `url()` as CSS writes one: in double quotes, in single quotes, or bare. An empty one holds no address. */
function cssAddresses(css: string): FoundAddress[] {
  const found: FoundAddress[] = [];
  let at = 0;
  while (at < css.length) {
    if (!startsWithIgnoringCase(css, CSS_URL_START, at)) {
      at = afterStringOrComment(css, at);
      continue;
    }
    const start = endOfRun(css, at + CSS_URL_START.length, isSpace);
    const url = QUOTES.has(css.charAt(start)) ? quotedUrl(css, start) : bareUrl(css, start);
    if (url.kind === 'address') {
      found.push({ address: url.address, at: url.at, role: 'file' });
    }
    at = Math.max(url.next, at + CSS_URL_START.length);
  }
  return found;
}

/** Where the string or comment that starts at `at` ends, as a `url(` in one is text; else the next character. */
function afterStringOrComment(css: string, at: number): number {
  if (css.startsWith('/*', at)) {
    const close = css.indexOf('*/', at + 2);
    return close === -1 ? css.length : close + 2;
  }
  if (!QUOTES.has(css.charAt(at))) {
    return at + 1;
  }
  let end = at + 1;
  while (end < css.length && css.charAt(end) !== css.charAt(at)) {
    // A backslash takes the character after it, so an escaped quote does not close the string.
    end += css.charAt(end) === '\\' ? 2 : 1;
  }
  return end + 1;
}

function quotedUrl(css: string, open: number): CssUrl {
  const close = css.indexOf(css.charAt(open), open + 1);
  const end = close === -1 ? -1 : endOfRun(css, close + 1, isSpace);
  if (end === -1 || css.charAt(end) !== ')') {
    return { kind: 'none', next: open };
  }
  const address = css.slice(open + 1, close);
  return address === '' ? { kind: 'none', next: end + 1 } : { kind: 'address', address, at: open + 1, next: end + 1 };
}

function bareUrl(css: string, start: number): CssUrl {
  const end = endOfRun(css, start, (character) => !BARE_URL_ENDS.has(character));
  const close = endOfRun(css, end, isSpace);
  if (css.charAt(close) !== ')') {
    // Passed over, but for a `url(` that ends where it does: one further in would run to the same end.
    return { kind: 'none', next: end - CSS_URL_START.length };
  }
  const address = css.slice(start, end);
  return address === '' ? { kind: 'none', next: close + 1 } : { kind: 'address', address, at: start, next: close + 1 };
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

// A `<script>` in any namespace, as one in an inline `<svg>` runs; a page's tag as HTML alone, as SVG has a `<title>`.
function tagProblems(element: DefaultTreeAdapterTypes.Element): HtmlProblem[] {
  const line = lineOf(element);
  const pageTag = PAGE_ELEMENTS.find((tag) => tag === element.tagName && element.namespaceURI === html.NS.HTML);
  return [
    ...(element.tagName === 'script' ? [{ kind: 'script' as const, line }] : []),
    ...(pageTag === undefined ? [] : [{ kind: 'pageTag' as const, line, tag: pageTag }]),
    ...(element.tagName === 'plaintext' ? [{ kind: 'plaintext' as const, line }] : [])
  ];
}

function attributeProblems({ element, attribute, written, line }: ReadAttribute): HtmlProblem[] {
  // A handler is `on` and letters alone, so a custom element's `only-icons` is not taken for one.
  const afterOn = attribute.name.startsWith('on') ? [...attribute.name.slice('on'.length)] : [];
  if (afterOn.length > 0 && afterOn.every((character) => LETTERS.has(character))) {
    return [{ kind: 'eventAttribute', line, attribute: attribute.name }];
  }
  if (attribute.name === 'srcdoc') {
    return [{ kind: 'srcdoc', line }];
  }
  const isAnimated =
    element.namespaceURI === html.NS.SVG &&
    SVG_ANIMATION_TAGS.has(element.tagName) &&
    ANIMATED_VALUES.has(attribute.name);
  // `values` lists the addresses an animation goes through, with a `;` between them.
  const addresses = isAnimated ? attribute.value.split(';') : [attribute.value];
  const runsScript =
    (isAnimated || addressRole(element, attribute.name) !== null) &&
    addresses.some((address) => asRead(address).toLowerCase().startsWith('javascript:'));
  return runsScript ? [{ kind: 'javascriptAddress', line, attribute: written }] : [];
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
  return PAGE_SELECTORS.some(
    (name) => startsWithIgnoringCase(selector, name) && !NAME_CHARACTERS.has(selector.charAt(name.length))
  );
}

/** Whether `text` has `start`, itself in lower case, at `at`, written in any case. */
const startsWithIgnoringCase = (text: string, start: string, at = 0): boolean =>
  text.slice(at, at + start.length).toLowerCase() === start;

const isSpace = (character: string): boolean => WHITE_SPACE.has(character);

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
  return SLASHES.has(address.charAt(0)) && !SLASHES.has(address.charAt(1));
};

// Empty, `#…` and `?…` are this page by design, and a scheme or a leading slash reads the same from every page.
const isRelativeAddress = (value: string): boolean => {
  const address = asRead(value);
  const first = address.charAt(0);
  const colon = address.indexOf(':');
  // A scheme, as `https:` is: a letter, then letters, digits, `+`, `.` or `-`, up to a colon.
  const hasScheme =
    colon > 0 &&
    LETTERS.has(first) &&
    [...address.slice(1, colon)].every((character) => SCHEME_CHARACTERS.has(character));
  return address !== '' && !SLASHES.has(first) && first !== '#' && first !== '?' && !hasScheme;
};
