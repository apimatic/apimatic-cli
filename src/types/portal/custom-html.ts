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
import { SiteAddress } from './config/site-address.js';

const PAGE_TAGS = ['html', 'head', 'body', 'meta', 'title', 'base'] as const;

/** A tag of a whole page, which a header or footer file, being a piece of one, may not hold. */
export type PageTag = (typeof PAGE_TAGS)[number];

/** Something in a header or footer file that fails the build, with the line it is written on. */
export type HtmlProblem =
  // In any namespace: one inside an inline `<svg>` runs as well.
  | { kind: 'script'; line: number }
  // `attribute` in lower case, as the browser reads it.
  | { kind: 'eventAttribute'; line: number; attribute: string }
  // The page it holds runs its scripts.
  | { kind: 'srcdoc'; line: number }
  | { kind: 'javascriptAddress'; line: number; attribute: string }
  | { kind: 'pageTag'; line: number; tag: PageTag }
  // No end tag closes one, so everything after it on the page would be text.
  | { kind: 'plaintext'; line: number }
  // `reason` is postcss's, such as 'Missed semicolon'.
  | { kind: 'unreadableCss'; line: number; reason: string }
  // A browser reads it from each page's own address, so it points somewhere else on every page.
  | { kind: 'relativeAddress'; line: number; address: string };

/** Something the build left out of, or changed in, what a header or footer file shows, with the line it is written on. */
export type HtmlChange =
  // Every one, so there is no list of font services to keep.
  | { kind: 'linkDropped'; line: number }
  // As a `<link>` is, being the same thing written in CSS.
  | { kind: 'importDropped'; line: number }
  // Named by the rule's page selectors alone, as a pasted reset lists dozens of others beside them.
  | { kind: 'pageSelectorReplaced'; line: number; selector: string };

/** An address into the portal, as written, before the path the portal is served under is added. */
export interface WrittenAddress {
  line: number;
  address: string;
}

/** A header or footer file as the portal shows it. */
export interface ShownHtml {
  // Written back out, so a tag, `<style>` or comment left open cannot swallow the page after it.
  html: string;
  changes: HtmlChange[];
  // Links and forms, for `resolve` to judge, as only it knows the pages.
  links: WrittenAddress[];
  // Images and the like, to be looked up in `static/`.
  files: WrittenAddress[];
  // Each `@font-face` of its `<style>` blocks, for the page to declare: one in a shadow root loads in WebKit alone.
  fontFaces: string[];
}

/** An address in an attribute's value or CSS, where it starts, and whether a browser goes there or loads it. */
interface FoundAddress {
  address: string;
  at: number;
  role: 'destination' | 'file';
}

// Writes the tree out as if it held no `<link>`, in a `<template>` as well.
const WITHOUT_LINKS: TreeAdapter<DefaultTreeAdapterMap> = {
  ...defaultTreeAdapter,
  getChildNodes: (node) =>
    defaultTreeAdapter
      .getChildNodes(node)
      .filter((child) => !(defaultTreeAdapter.isElementNode(child) && child.tagName === 'link'))
};

// The attributes whose address a browser follows or loads, and so runs when it is a `javascript:` one.
const ADDRESS_ATTRIBUTES = ['href', 'xlink:href', 'src', 'action', 'formaction', 'data'];

// A link or a form's destination; in the tree, parse5 has made `xlink:href` an `href` with a prefix.
const DESTINATION_ATTRIBUTES = ['href', 'xlink:href', 'action', 'formaction'];

// Left out or refused, so their addresses are not spoken of.
const UNSHOWN_TAGS = ['link', 'base', 'script'];

// A `url()` as CSS writes one, quoted or not.
const CSS_URL = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;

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

/** A header or footer file as the portal shows it, its addresses under `site`'s path, or every problem it holds. */
export function parseCustomHtml(contents: string, site: SiteAddress | null): Result<ShownHtml, HtmlProblem[]> {
  // In a `div`, as the shadow root's mode wrapper holds it: a stray `</div>` is dropped rather than closing the wrapper.
  const wrapper = defaultTreeAdapter.createElement('div', html.NS.HTML, []);
  // `new this` in parse5 makes the parser one of ours.
  const parser = StartTagRecorder.getFragmentParser<DefaultTreeAdapterMap>(wrapper, {
    sourceCodeLocationInfo: true
  }) as StartTagRecorder;
  parser.tokenizer.write(contents, true);
  const fragment = parser.getFragment();
  const nodes = descendantsOf(fragment);
  const styles = Result.combineWithAllErrors(nodes.filter(isStyleText).map((text) => readStyle(text, site)));
  const addresses = parser.written
    .filter(({ name }) => !UNSHOWN_TAGS.includes(name))
    .flatMap(({ name, attributes }) =>
      attributes.flatMap((attribute) =>
        addressesIn(name, attribute.name, attribute.value).map((found) => ({
          ...found,
          line: attribute.line + linesBefore(attribute.value, found.at)
        }))
      )
    );
  const problems = [
    ...parser.written.flatMap(problemsIn),
    ...addresses
      .filter(({ address }) => isRelativeAddress(address))
      .map(({ line, address }): HtmlProblem => ({ kind: 'relativeAddress', line, address: asRead(address) })),
    ...(styles.isErr() ? styles.error.flat() : [])
  ];
  if (styles.isErr() || problems.length > 0) {
    return err(problems.sort((a, b) => a.line - b.line));
  }
  for (const { text, css } of styles.value) {
    text.value = css;
  }
  if (site !== null) {
    for (const element of nodes.filter(defaultTreeAdapter.isElementNode)) {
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
    ...styles.value.flatMap((style) => style.changes)
  ];
  const inPortal = (role: FoundAddress['role']) =>
    addresses
      .filter((found) => found.role === role && isPortalPath(found.address))
      .map(({ line, address }) => ({ line, address: asRead(address) }));
  return ok({
    html: serialize(fragment, { treeAdapter: WITHOUT_LINKS }),
    changes: changes.sort((a, b) => a.line - b.line),
    links: inPortal('destination'),
    files: [...inPortal('file'), ...styles.value.flatMap((style) => style.files)].sort((a, b) => a.line - b.line),
    fontFaces: styles.value.flatMap((style) => style.fontFaces)
  });
}

/** Every address in an attribute's value: a link's, a file's, each of a `srcset`, each `url()` of a `style`. */
function addressesIn(tag: string, attribute: string, value: string): FoundAddress[] {
  // An `<iframe>` shows a page, as a link goes to one.
  if (DESTINATION_ATTRIBUTES.includes(attribute) || (tag === 'iframe' && attribute === 'src')) {
    return [{ address: value, at: 0, role: 'destination' }];
  }
  if (attribute === 'src' || attribute === 'poster') {
    return [{ address: value, at: 0, role: 'file' }];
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
    const address = candidate.replace(/,+$/, '');
    found.push({ address, at, role: 'file' });
    // Its descriptors, such as `2x`, run to the next comma, unless the address ended with one.
    const next = address === candidate ? value.indexOf(',', at + candidate.length) : at + candidate.length - 1;
    at = next === -1 ? value.length : next + 1;
  }
  return found;
}

function cssAddresses(css: string): FoundAddress[] {
  return [...css.matchAll(CSS_URL)].map((match) => ({
    address: match[2],
    at: match.index + match[0].indexOf(match[2], 'url('.length),
    role: 'file'
  }));
}

/** `value` with each address into the portal in it put under `site`'s path. */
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
    if (attribute.name.startsWith('on')) {
      problems.push({ kind: 'eventAttribute', line: attribute.line, attribute: attribute.name });
    } else if (attribute.name === 'srcdoc') {
      problems.push({ kind: 'srcdoc', line: attribute.line });
    } else if (
      ADDRESS_ATTRIBUTES.includes(attribute.name) &&
      asRead(attribute.value).toLowerCase().startsWith('javascript:')
    ) {
      problems.push({ kind: 'javascriptAddress', line: attribute.line, attribute: attribute.name });
    }
  }
  return problems;
}

/** Every node under `node`, in a `<template>` as well, in the order written. */
function descendantsOf(node: DefaultTreeAdapterTypes.Node): DefaultTreeAdapterTypes.Node[] {
  if (!('childNodes' in node)) {
    return [];
  }
  // parse5 gives only an HTML `<template>` content of its own.
  const children = 'content' in node ? node.content.childNodes : node.childNodes;
  return children.flatMap((child) => [child, ...descendantsOf(child)]);
}

/** The text of a `<style>` block, in an inline `<svg>` as well. */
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

/** A `<style>` block's text as the portal shows it. */
interface ShownStyle {
  text: DefaultTreeAdapterTypes.TextNode;
  css: string;
  changes: HtmlChange[];
  files: WrittenAddress[];
  fontFaces: string[];
}

function readStyle(
  text: DefaultTreeAdapterTypes.TextNode,
  site: SiteAddress | null
): Result<ShownStyle, HtmlProblem[]> {
  // postcss counts lines from the start of the block; the customer counts them from the start of the file.
  const lineInFile = (line = 1): number => (text.sourceCodeLocation?.startLine ?? 1) + line - 1;
  return readCss(text.value)
    .mapErr((error): HtmlProblem[] => [{ kind: 'unreadableCss', line: lineInFile(error.line), reason: error.reason }])
    .andThen((root) => {
      const problems: HtmlProblem[] = [];
      const files: WrittenAddress[] = [];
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
      if (problems.length > 0) {
        return err(problems);
      }
      const changes: HtmlChange[] = [];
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
      return ok({ text, css: root.toString(), changes, files, fontFaces });
    });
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
  while (start < end && address.charCodeAt(start) <= 0x20) {
    start += 1;
  }
  while (end > start && address.charCodeAt(end - 1) <= 0x20) {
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
