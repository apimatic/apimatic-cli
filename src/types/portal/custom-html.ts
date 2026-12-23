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
import valueParser from 'postcss-value-parser';
import { withoutTrailing } from '../../utils/string-utils.js';
import { SiteAddress } from './config/site-address.js';
import { addressFromRoot } from './portal-addresses.js';

// parse5 makes no element of these three in a piece of a page, and one of the other three.
const TRACELESS_PAGE_TAGS = ['html', 'head', 'body'] as const;
const PAGE_ELEMENTS = ['meta', 'title', 'base'] as const;

export type PageTag = (typeof TRACELESS_PAGE_TAGS)[number] | (typeof PAGE_ELEMENTS)[number];

export type HtmlProblem =
  // `loadsFile` for one with a `src`, a script file already, which `portal.scripts` loads instead.
  | { kind: 'script'; line: number; loadsFile: boolean }
  | { kind: 'eventAttribute'; line: number; attribute: string }
  | { kind: 'srcdoc'; line: number }
  | { kind: 'javascriptAddress'; line: number; attribute: string }
  | { kind: 'pageTag'; line: number; tag: PageTag }
  | { kind: 'plaintext'; line: number }
  // `reason` is postcss's, such as 'Missed semicolon'.
  | { kind: 'unreadableCss'; line: number; reason: string }
  | { kind: 'relativeAddress'; line: number; address: string };

export type HtmlNotice =
  | { kind: 'linkDropped'; line: number }
  | { kind: 'importDropped'; line: number }
  // `selector` holds the rule's selectors that start at the page alone: a pasted reset lists dozens of others.
  // `instead`: each without its page part, as the wrapper of the file carries the page's `.dark`, `.light` and `data-theme`.
  | { kind: 'pageSelector'; line: number; selector: string; instead: string };

/** An address into the portal, as written, before the path the portal is served under is added. */
export interface WrittenAddress {
  line: number;
  address: string;
}

export interface ShownHtml {
  // Written back out, so a tag, `<style>` or comment left open cannot swallow the page after it.
  html: string;
  notices: HtmlNotice[];
  /** Each `@font-face` of its `<style>` blocks, for the page to declare: one in a shadow root loads in WebKit alone. */
  fontFaces: string[];
}

export interface ParsedHtml {
  shown: Result<ShownHtml, HtmlProblem[]>;
  /** Images and the like, to be looked up in `static/` whether or not it has problems. */
  files: WrittenAddress[];
  /** The stylesheets it links from `static/`, which `files` holds too: the CSS of each is shown in its place. */
  stylesheets: WrittenAddress[];
}

export interface ShownStylesheet {
  css: string;
  notices: HtmlNotice[];
  fontFaces: string[];
}

export interface ParsedStylesheet {
  shown: Result<ShownStylesheet, HtmlProblem[]>;
  files: WrittenAddress[];
}

/** Whether a browser goes to an address, as for a link or a form, or loads it, as for an image. */
type AddressRole = 'destination' | 'file';

interface FoundAddress {
  address: string;
  at: number;
  role: AddressRole;
}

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

// Left out or refused, so their addresses are not spoken of.
const UNSHOWN_TAGS = new Set(['link', 'base', 'script']);

// A selector that starts at the page: nothing in a shadow root is the page's `html`, its `body` or its root.
const PAGE_SELECTORS = ['html', 'body', ':root'];

// What a rule for the header or footer itself is written with, in place of the page.
const HOST = ':host';
const COMBINATORS = new Set('>+~');
const OPENING = new Set('([');
const CLOSING = new Set(')]');

const LETTERS = new Set('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ');
// What a CSS name goes on with: `html-card` and `body_x` are names of their own.
const NAME_CHARACTERS = new Set([...LETTERS, ...'0123456789_-']);
const SCHEME_CHARACTERS = new Set([...LETTERS, ...'0123456789+.-']);
const SLASHES = new Set('/\\');
// As CSS and HTML read it: a non-breaking space is part of an address.
const WHITE_SPACE = new Set(' \t\n\r\f');
// CSS reads a `url()` written bare as no address once it holds one of these.
const NOT_IN_BARE_URL = new Set([...WHITE_SPACE, '"', "'", '(']);

interface ReadAttribute {
  element: DefaultTreeAdapterTypes.Element;
  attribute: Token.Attribute;
  written: string;
  line: number;
  addresses: FoundAddress[];
}

/** `cssOf` answers the CSS to show for a stylesheet linked at an address into the portal; else the link is left out. */
export function parseCustomHtml(
  contents: string,
  site: SiteAddress | null,
  cssOf: (address: string) => string | null = () => null
): ParsedHtml {
  const { fragment, tracelessPageTags } = parseFragment(contents);
  const nodes = descendantsOf(fragment);
  const elements = nodes
    .filter((node) => defaultTreeAdapter.isElementNode(node))
    .map((element) => ({ element, attributes: attributesOf(element) }));
  const attributes = elements.flatMap((each) => each.attributes);
  const styles = nodes
    .filter(isStyleText)
    .map((text) => ({ text, ...readCss(text.value, text.sourceCodeLocation?.startLine ?? 1, site, null) }));
  const links = elements
    .filter(({ element }) => element.tagName === 'link')
    .map((each) => ({ element: each.element, stylesheet: stylesheetLink(each) }));
  const linkedStylesheets = links.flatMap(({ stylesheet }) => (stylesheet === null ? [] : [stylesheet]));
  const stylesheets = linkedStylesheets.filter(({ address }) => isPortalPath(address));
  const addresses = attributes.flatMap(({ attribute, line, addresses: found }) =>
    found.map((each) => ({ ...each, line: line + linesBefore(attribute.value, each.at) }))
  );
  const loaded = addresses
    .filter((found) => found.role === 'file' && isPortalPath(found.address))
    .map(({ line, address }) => ({ line, address: asRead(address) }));
  const files = distinct([...loaded, ...stylesheets, ...styles.flatMap((style) => style.files)]).sort(byLine);
  const problems = distinct([
    ...tracelessPageTags,
    ...elements.flatMap((each) => [...tagProblems(each.element), ...each.attributes.flatMap(attributeProblems)]),
    ...[...addresses, ...linkedStylesheets]
      .filter(({ address }) => isRelativeAddress(address))
      .map(({ line, address }) => relativeAddress(line, asRead(address))),
    ...styles.flatMap((style) => style.problems)
  ]).sort(byLine);
  if (problems.length > 0) {
    return { shown: err(problems), files, stylesheets };
  }
  for (const { text, css } of styles) {
    text.value = css;
  }
  if (site !== null) {
    for (const { attribute, addresses: found } of attributes) {
      attribute.value = underPath(attribute.value, found, site);
    }
  }
  // In the link's place, so the rules after it still win, as they would over the stylesheet it loads.
  for (const { element, stylesheet } of links) {
    const css = stylesheet !== null && isPortalPath(stylesheet.address) ? cssOf(stylesheet.address) : null;
    const parent = defaultTreeAdapter.getParentNode(element);
    if (css !== null && parent !== null) {
      // `<style>` takes a link's `media` as the link does, so a print stylesheet stays off the screen.
      const media = element.attrs.filter(({ name, namespace }) => name === 'media' && namespace === undefined);
      const style = defaultTreeAdapter.createElement('style', html.NS.HTML, media);
      defaultTreeAdapter.insertText(style, withoutStyleEnd(css));
      defaultTreeAdapter.insertBefore(parent, style, element);
      defaultTreeAdapter.detachNode(element);
    }
  }
  const notices = distinct([
    ...links
      .filter(({ stylesheet }) => stylesheet === null || !isPortalPath(stylesheet.address))
      .map(({ element }): HtmlNotice => ({ kind: 'linkDropped', line: lineOf(element) })),
    ...styles.flatMap((style) => style.notices)
  ]).sort(byLine);
  const shown = {
    html: serialize(fragment, { treeAdapter: WITHOUT_LINKS, scriptingEnabled: false }),
    notices,
    fontFaces: styles.flatMap((style) => style.fontFaces)
  };
  return { shown: ok(shown), files, stylesheets };
}

/** A stylesheet a header or footer file links from `static/`, as the page holds it; `from` is the address it is at. */
export function parseStylesheet(contents: string, from: string, site: SiteAddress | null): ParsedStylesheet {
  const { css, problems, notices, files, fontFaces } = readCss(contents, 1, site, from);
  const shown: Result<ShownStylesheet, HtmlProblem[]> =
    problems.length > 0
      ? err(distinct(problems).sort(byLine))
      : ok({ css, notices: distinct(notices).sort(byLine), fontFaces });
  return { shown, files: distinct(files).sort(byLine) };
}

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
  const parser = Recorder.getFragmentParser<DefaultTreeAdapterMap>(wrapper, {
    sourceCodeLocationInfo: true,
    scriptingEnabled: false
  });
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

/** Where a `<link>` that a browser applies as a stylesheet is written: its `rel` holds `stylesheet` and not `alternate`. */
function stylesheetLink({
  element,
  attributes
}: {
  element: DefaultTreeAdapterTypes.Element;
  attributes: ReadAttribute[];
}): WrittenAddress | null {
  const named = (name: string) => attributes.find(({ written }) => written === name);
  const rel = named('rel')?.attribute.value.toLowerCase() ?? '';
  const words = new Set(
    [...rel]
      .map((character) => (isSpace(character) ? ' ' : character))
      .join('')
      .split(' ')
  );
  const href = named('href');
  const applies = element.namespaceURI === html.NS.HTML && words.has('stylesheet') && !words.has('alternate');
  return applies && href !== undefined ? { line: href.line, address: asRead(href.attribute.value) } : null;
}

const ESCAPED_STYLE_END = String.raw`<\/`;

// A `</style` in one of its strings or comments would close the block; CSS reads `\/` as `/`.
function withoutStyleEnd(css: string): string {
  const lower = css.toLowerCase();
  let written = '';
  let from = 0;
  for (let at = lower.indexOf('</style'); at !== -1; at = lower.indexOf('</style', from)) {
    written += css.slice(from, at) + ESCAPED_STYLE_END;
    from = at + '</'.length;
  }
  return written + css.slice(from);
}

const byLine = (left: { line: number }, right: { line: number }): number => left.line - right.line;

// Said once: two scripts on one line are one thing to fix there, and a minified stylesheet holds many rules on one.
const distinct = <Item>(items: Item[]): Item[] => [
  ...new Map(items.map((item) => [JSON.stringify(item), item])).values()
];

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

// A string's address starts after its quote. Bare, the parser reads it as one word only when `url` is in lower case.
function cssAddresses(css: string): FoundAddress[] {
  const found: FoundAddress[] = [];
  valueParser(css).walk((node) => {
    if (node.type !== 'function' || node.value.toLowerCase() !== 'url' || node.unclosed || node.nodes.length === 0) {
      return;
    }
    const [first] = node.nodes;
    const isString = first.type === 'string';
    const at = first.sourceIndex + (isString ? 1 : 0);
    const end = isString ? at + first.value.length : node.nodes[node.nodes.length - 1].sourceEndIndex;
    const address = css.slice(at, end);
    const holdsOneAddress = isString
      ? node.nodes.length === 1
      : endOfRun(address, 0, (character) => !NOT_IN_BARE_URL.has(character)) === address.length;
    if (holdsOneAddress && address !== '') {
      found.push({ address, at, role: 'file' });
    }
  });
  return found;
}

function endOfRun(text: string, start: number, isInRun: (character: string) => boolean): number {
  let end = start;
  while (end < text.length && isInRun(text[end])) {
    end += 1;
  }
  return end;
}

/** `value` with each found address that `instead` answers for written as its answer. */
function replaced(value: string, found: FoundAddress[], instead: (address: string) => string | null): string {
  return [...found].reverse().reduce((text, { address, at }) => {
    const written = instead(address);
    return written === null ? text : `${text.slice(0, at)}${written}${text.slice(at + address.length)}`;
  }, value);
}

const underPath = (value: string, found: FoundAddress[], site: SiteAddress): string =>
  replaced(value, found, (address) => (isPortalPath(address) ? site.pathOf(asRead(address)) : null));

const relativeAddress = (line: number, address: string): HtmlProblem => ({ kind: 'relativeAddress', line, address });

const linesBefore = (text: string, at: number): number => text.slice(0, at).split('\n').length - 1;

// A `<script>` in any namespace, as one in an inline `<svg>` runs; a page's tag as HTML alone, as SVG has a `<title>`.
function tagProblems(element: DefaultTreeAdapterTypes.Element): HtmlProblem[] {
  const line = lineOf(element);
  const pageTag = PAGE_ELEMENTS.find((tag) => tag === element.tagName && element.namespaceURI === html.NS.HTML);
  return [
    ...(element.tagName === 'script'
      ? [{ kind: 'script' as const, line, loadsFile: element.attrs.some(({ name }) => name === 'src') }]
      : []),
    ...(pageTag === undefined ? [] : [{ kind: 'pageTag' as const, line, tag: pageTag }]),
    ...(element.tagName === 'plaintext' ? [{ kind: 'plaintext' as const, line }] : [])
  ];
}

/** A handler is `on` and letters alone, so a custom element's `only-icons` is not taken for one. */
export function isEventAttribute(name: string): boolean {
  const afterOn = name.startsWith('on') ? name.slice('on'.length) : '';
  return afterOn !== '' && endOfRun(afterOn, 0, (character) => LETTERS.has(character)) === afterOn.length;
}

function attributeProblems({ element, attribute, written, line }: ReadAttribute): HtmlProblem[] {
  if (isEventAttribute(attribute.name)) {
    return [{ kind: 'eventAttribute', line, attribute: attribute.name }];
  }
  if (attribute.name === 'srcdoc') {
    return [{ kind: 'srcdoc', line }];
  }
  const runsScript =
    addressRole(element, attribute.name) !== null && asRead(attribute.value).toLowerCase().startsWith('javascript:');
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
const parsedCss = Result.fromThrowable(parseCss, (error): CssSyntaxError => {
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

interface ReadCss {
  css: string;
  problems: HtmlProblem[];
  notices: HtmlNotice[];
  files: WrittenAddress[];
  fontFaces: string[];
}

/** CSS as the page holds it, written from line `firstLine` of its file; `from` is where a linked stylesheet is. */
function readCss(written: string, firstLine: number, site: SiteAddress | null, from: string | null): ReadCss {
  // postcss counts lines from the start of the CSS; the customer counts them from the start of the file.
  const lineInFile = (line = 1): number => firstLine + line - 1;
  const problems: HtmlProblem[] = [];
  const notices: HtmlNotice[] = [];
  const files: WrittenAddress[] = [];
  const read = parsedCss(withoutHidingMarks(written));
  if (read.isErr()) {
    problems.push({ kind: 'unreadableCss', line: lineInFile(read.error.line), reason: read.error.reason });
    return { css: written, problems, notices, files, fontFaces: [] };
  }
  const root = read.value;
  const fontFaceRules = atRulesNamed(root, 'font-face');
  root.walkDecls((declaration) => {
    const found = cssAddresses(declaration.value);
    for (const { address, at } of found) {
      const line = lineInFile(declaration.source?.start?.line) + linesBefore(declaration.value, at);
      if (isRelativeAddress(address) && from === null) {
        problems.push(relativeAddress(line, asRead(address)));
      } else if (isPortalPath(address) || isRelativeAddress(address)) {
        files.push({ line, address: asRead(address) });
      }
    }
    // A stylesheet's addresses resolve against the stylesheet, and in the page they would resolve against the page.
    const fromRoot =
      from === null
        ? declaration.value
        : replaced(declaration.value, found, (address) =>
            isRelativeAddress(address) ? addressFromRoot(asRead(address), from) : null
          );
    if (fromRoot !== declaration.value) {
      declaration.value = fromRoot;
    }
  });
  // Taken before the path goes in: Vite puts it on a `static/` file in the page's stylesheet.
  const fontFaces = fontFaceRules.map(String);
  if (site !== null) {
    root.walkDecls((declaration) => {
      const shown = underPath(declaration.value, cssAddresses(declaration.value), site);
      if (shown !== declaration.value) {
        declaration.value = shown;
      }
    });
  }
  for (const rule of atRulesNamed(root, 'import')) {
    notices.push({ kind: 'importDropped', line: lineInFile(rule.source?.start?.line) });
    rule.remove();
  }
  // Left as written: the customer's CSS is theirs to aim, and the notice says where the rule does nothing.
  root.walkRules((rule) => {
    const atThePage = rule.selectors.filter(startsAtPage);
    if (atThePage.length > 0) {
      notices.push({
        kind: 'pageSelector',
        line: lineInFile(rule.source?.start?.line),
        selector: atThePage.join(', '),
        instead: [...new Set(atThePage.map(withoutPage))].join(', ')
      });
    }
  });
  for (const rule of fontFaceRules) {
    rule.remove();
  }
  return { css: root.toString(), problems, notices, files, fontFaces };
}

function atRulesNamed(root: Root, name: string): AtRule[] {
  const rules: AtRule[] = [];
  root.walkAtRules((rule) => {
    if (rule.name.toLowerCase() === name) {
      rules.push(rule);
    }
  });
  return rules;
}

/** The `html`, `body` or `:root` a selector starts with, as written, or null. */
function pageAt(selector: string): string | null {
  const name = PAGE_SELECTORS.find(
    (each) =>
      selector.slice(0, each.length).toLowerCase() === each && !NAME_CHARACTERS.has(selector.charAt(each.length))
  );
  return name === undefined ? null : selector.slice(0, name.length);
}

const startsAtPage = (selector: string): boolean => pageAt(selector) !== null;

/**
 * The selector without its `html`, `body` or `:root` part, or `:host` when nothing is left: `html.light .bar` is
 * `.light .bar`, `body > .bar` is `.bar`, and `:root` is `:host`.
 */
function withoutPage(selector: string): string {
  let rest = selector;
  for (let page = pageAt(rest); page !== null; page = pageAt(rest)) {
    const after = rest.slice(page.length);
    // What the page part is qualified by, such as `.dark` or `[data-theme="dark"]`, the wrapper carries too.
    if (compoundEnd(after) > 0) {
      return after;
    }
    rest = withoutCombinator(after);
  }
  return rest === '' ? HOST : rest;
}

/** Where the first compound selector of `selector` ends: at white space or a combinator outside brackets. */
function compoundEnd(selector: string): number {
  let depth = 0;
  for (let at = 0; at < selector.length; at += 1) {
    const character = selector.charAt(at);
    if (depth === 0 && (isSpace(character) || COMBINATORS.has(character))) {
      return at;
    }
    if (character === '\\') {
      at += 1;
    } else if (OPENING.has(character)) {
      depth += 1;
    } else if (CLOSING.has(character)) {
      depth -= 1;
    }
  }
  return selector.length;
}

/** `selector` without the white space and the one combinator it starts with. */
function withoutCombinator(selector: string): string {
  let at = 0;
  while (isSpace(selector.charAt(at))) {
    at += 1;
  }
  if (COMBINATORS.has(selector.charAt(at))) {
    at += 1;
  }
  while (isSpace(selector.charAt(at))) {
    at += 1;
  }
  return selector.slice(at);
}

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
  // A scheme, as `https:` is: a letter, then letters, digits, `+`, `.` or `-`, up to a colon.
  const hasScheme =
    LETTERS.has(first) && address.charAt(endOfRun(address, 1, (character) => SCHEME_CHARACTERS.has(character))) === ':';
  return address !== '' && !SLASHES.has(first) && first !== '#' && first !== '?' && !hasScheme;
};
