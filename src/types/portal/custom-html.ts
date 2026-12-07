import { err, ok, Result } from 'neverthrow';
import {
  defaultTreeAdapter,
  DefaultTreeAdapterMap,
  DefaultTreeAdapterTypes,
  html,
  Parser,
  serialize,
  Token,
  TreeAdapter
} from 'parse5';
import { AtRule, CssSyntaxError, parse as parseCss } from 'postcss';
import selectorParser from 'postcss-selector-parser';
import { withoutTrailing } from '../../utils/string-utils.js';
import { SiteAddress } from './config/site-address.js';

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

/** Something the build left out of, or changed in, what a header or footer file shows, with its line. */
export type HtmlChange =
  | { kind: 'linkDropped'; line: number }
  | { kind: 'importDropped'; line: number }
  // `selector` holds the rule's page selectors alone: a pasted reset lists dozens of others beside them.
  | { kind: 'pageSelectorReplaced'; line: number; selector: string };

/** An address into the portal, as written, before the path the portal is served under is added. */
export interface WrittenAddress {
  line: number;
  address: string;
}

export interface ShownHtml {
  // Written back out, so a tag, `<style>` or comment left open cannot swallow the page after it.
  html: string;
  changes: HtmlChange[];
  /** Links and forms, which are judged where the pages are known. */
  links: WrittenAddress[];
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

// A `url()` as CSS writes one: in double quotes, in single quotes, or bare.
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"')]*))\s*\)/gi;

// A handler is `on` and letters alone, so a custom element's `only-icons` is not taken for one.
const EVENT_ATTRIBUTE = /^on[a-z]+$/;

/** A start tag as it was written, before the parser drops or adjusts it, each attribute with its own line. */
interface WrittenTag {
  name: string;
  line: number;
  attributes: { name: string; value: string; line: number }[];
}

/** parse5's parser, keeping each start tag: a `<body>` in a fragment leaves no trace in the tree, and no error. */
class StartTagRecorder extends Parser<DefaultTreeAdapterMap> {
  public readonly written: WrittenTag[] = [];

  public override onStartTag(token: Token.TagToken): void {
    this.written.push(writtenTag(token));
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
  const changes = [
    ...parser.written
      .filter(({ name }) => name === 'link')
      .map(({ line }): HtmlChange => ({ kind: 'linkDropped', line })),
    ...styles.flatMap((style) => style.changes)
  ];
  changes.sort(byLine);
  const shown = {
    html: serialize(fragment, { treeAdapter: WITHOUT_LINKS }),
    changes,
    links: inPortal('destination'),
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
    at += (/^[\s,]*/.exec(value.slice(at)) ?? [''])[0].length;
    const candidate = (/^\S+/.exec(value.slice(at)) ?? [''])[0];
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

function cssAddresses(css: string): FoundAddress[] {
  return [...css.matchAll(CSS_URL)].map((match) => {
    const address = match[1] ?? match[2] ?? match[3];
    return { address, at: match.index + match[0].indexOf(address, 'url('.length), role: 'file' };
  });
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
function writtenTag({ tagName, attrs, location }: Token.TagToken): WrittenTag {
  const line = location?.startLine ?? 1;
  return {
    name: tagName,
    line,
    attributes: attrs.map(({ name, value }) => ({ name, value, line: location?.attrs?.[name]?.startLine ?? line }))
  };
}

// Read from the tag as written, in any namespace: a `<script>` inside an inline `<svg>` runs as well.
function problemsIn({ name, line, attributes }: WrittenTag): HtmlProblem[] {
  const problems: HtmlProblem[] = [];
  if (name === 'script') {
    problems.push({ kind: 'script', line });
  }
  const tag = PAGE_TAGS.find((pageTag) => pageTag === name);
  if (tag !== undefined) {
    problems.push({ kind: 'pageTag', line, tag });
  }
  if (name === 'plaintext') {
    problems.push({ kind: 'plaintext', line });
  }
  for (const attribute of attributes) {
    if (EVENT_ATTRIBUTE.test(attribute.name)) {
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
  changes: HtmlChange[];
  files: WrittenAddress[];
  fontFaces: string[];
}

function readStyle(text: DefaultTreeAdapterTypes.TextNode, site: SiteAddress | null): ReadStyle {
  // postcss counts lines from the start of the block; the customer counts them from the start of the file.
  const lineInFile = (line = 1): number => (text.sourceCodeLocation?.startLine ?? 1) + line - 1;
  const problems: HtmlProblem[] = [];
  const changes: HtmlChange[] = [];
  const files: WrittenAddress[] = [];
  const read = readCss(withoutHidingMarks(text.value));
  if (read.isErr()) {
    problems.push({ kind: 'unreadableCss', line: lineInFile(read.error.line), reason: read.error.reason });
    return { text, css: text.value, problems, changes, files, fontFaces: [] };
  }
  const root = read.value;
  const fontFaceRules: AtRule[] = [];
  root.walkAtRules(/^font-face$/i, (rule) => {
    fontFaceRules.push(rule);
  });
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
  // At-rule names are read in any case, as a browser reads them.
  root.walkAtRules(/^import$/i, (rule) => {
    changes.push({ kind: 'importDropped', line: lineInFile(rule.source?.start?.line) });
    rule.remove();
  });
  root.walkRules((rule) => {
    const { selectors, onThePage } = onTheWrapper(rule.selector);
    if (selectors !== rule.selector) {
      rule.selector = selectors;
    }
    if (onThePage.length > 0) {
      changes.push({
        kind: 'pageSelectorReplaced',
        line: lineInFile(rule.source?.start?.line),
        selector: onThePage.join(', ')
      });
    }
  });
  for (const rule of fontFaceRules) {
    rule.remove();
  }
  return { text, css: root.toString(), problems, changes, files, fontFaces };
}

// The mode wrapper: it has no box, so page layout does nothing on it, while variables, font and colour pass down.
const WRAPPER = ':host > [data-theme]';

const isPageNode = (node: selectorParser.Node): boolean =>
  (node.type === 'tag' && /^(html|body)$/i.test(node.value)) || (node.type === 'pseudo' && /^:root$/i.test(node.value));

// A selector list it cannot read is left as written.
const parseSelectors = Result.fromThrowable((selectors: string) =>
  selectorParser().astSync(selectors, { lossless: true })
);

/** Each selector that starts at the page, aimed at the wrapper; `onThePage` are those that style the page itself. */
function onTheWrapper(selectors: string): { selectors: string; onThePage: string[] } {
  const parsed = parseSelectors(selectors);
  if (parsed.isErr()) {
    return { selectors, onThePage: [] };
  }
  const onThePage: string[] = [];
  const shown = parsed.value.nodes.map((selector) => {
    const { nodes } = selector;
    // Where the leading compounds that name the page end: at the combinator after them, or at the selector's end.
    let end = 0;
    for (let start = 0; start < nodes.length; ) {
      const combinator = nodes.findIndex((node, at) => at >= start && node.type === 'combinator');
      const stop = combinator === -1 ? nodes.length : combinator;
      if (!nodes.slice(start, stop).some(isPageNode)) {
        break;
      }
      end = stop;
      start = stop + 1;
    }
    if (end === 0) {
      return String(selector);
    }
    if (end === nodes.length) {
      onThePage.push(String(selector).trim());
    }
    const kept = nodes
      .slice(0, end)
      .filter((node) => node.type !== 'combinator' && node.type !== 'universal' && !isPageNode(node))
      .map((node) => String(node).trim())
      .join('');
    return `${nodes[0].spaces.before}${WRAPPER}${kept}${nodes.slice(end).map(String).join('')}`;
  });
  return { selectors: shown.join(','), onThePage };
}

/** An address as a browser reads it: tabs and line breaks dropped, then spaces and control characters around it. */
function asRead(value: string): string {
  const address = value.replace(/[\t\n\r]/g, '');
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
const isPortalPath = (value: string): boolean => /^[/\\](?![/\\])/.test(asRead(value));

// Empty, `#…` and `?…` are this page by design, and a scheme or a leading slash reads the same from every page.
const isRelativeAddress = (value: string): boolean => {
  const address = asRead(value);
  return address !== '' && !/^([/\\#?]|[a-z][a-z\d+.-]*:)/i.test(address);
};
