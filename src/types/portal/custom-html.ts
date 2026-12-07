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
import { CssSyntaxError, parse as parseCss } from 'postcss';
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
  // No end tag closes one, so everything after it on the page, the page's scripts included, would be text.
  | { kind: 'plaintext'; line: number }
  // CSS in a `<style>` block, with postcss's reason, such as 'Missed semicolon'. Most of these make a browser drop a
  // declaration or a rule without a word.
  | { kind: 'unreadableCss'; line: number; reason: string }
  // A link or a form's address with neither a scheme nor a leading slash, as written: a browser reads it from each
  // page's own address, so it points somewhere else on every page.
  | { kind: 'relativeAddress'; line: number; address: string };

/** Something the build left out of, or changed in, what a header or footer file shows, with the line it is written on. */
export type HtmlChange =
  // Every one, not only a font service's, so there is no list of hosts to keep: a site stylesheet dropped leaves the
  // part unstyled, which is seen at once.
  | { kind: 'linkDropped'; line: number }
  // As a `<link>` is, being the same thing written in CSS.
  | { kind: 'importDropped'; line: number }
  // A rule on the page itself, `:root`, `html` or `body`, applied to the mode wrapper. `selector` is those of the rule's
  // selectors, as written: a pasted reset lists dozens of others beside them. One that goes on to an element inside,
  // such as `html.dark .x`, works as on the customer's site and is rewritten without a word.
  | { kind: 'pageSelectorReplaced'; line: number; selector: string };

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

// The attributes whose address a browser goes to, as a link or a form's destination. In the tree, parse5 has made
// `xlink:href` an `href` with a prefix.
const DESTINATION_ATTRIBUTES = ['href', 'xlink:href', 'action', 'formaction'];

/** A start tag as it was written, before the parser drops or adjusts it, each attribute with its own line. */
interface WrittenTag {
  name: string;
  line: number;
  attributes: { name: string; value: string; line: number }[];
}

/**
 * parse5's parser, keeping each start tag it is given. A `<body>` written in a piece of a page leaves no trace in the
 * tree, and parse5 reports no error for it, so its line can only be had here.
 */
class StartTagRecorder extends Parser<DefaultTreeAdapterMap> {
  public readonly written: WrittenTag[] = [];

  public override onStartTag(token: Token.TagToken): void {
    this.written.push(writtenTag(token));
    super.onStartTag(token);
  }
}

/** A link or a form's address into the portal, as written, before the path the portal is served under is added. */
export interface PortalLink {
  line: number;
  address: string;
}

/** The HTML of a header or footer file, as the portal shows it. */
export class CustomHtml {
  private constructor(
    private readonly markup: string,
    private readonly changed: HtmlChange[],
    private readonly links: PortalLink[]
  ) {}

  /**
   * The HTML to show, or every problem it holds, in the order written. A link into the portal is put under the path
   * `site` is served at; with no `site.url`, the portal is at the root of its host.
   */
  public static parse(contents: string, site: SiteAddress | null): Result<CustomHtml, HtmlProblem[]> {
    // In a `div`, as the shadow root's mode wrapper holds it: a stray `</div>` is dropped rather than closing the wrapper.
    const wrapper = defaultTreeAdapter.createElement('div', html.NS.HTML, []);
    // `new this` in parse5 makes the parser one of ours.
    const parser = StartTagRecorder.getFragmentParser<DefaultTreeAdapterMap>(wrapper, {
      sourceCodeLocationInfo: true
    }) as StartTagRecorder;
    parser.tokenizer.write(contents, true);
    const fragment = parser.getFragment();
    const nodes = descendantsOf(fragment);
    const styles = Result.combineWithAllErrors(nodes.filter(isStyleText).map(readStyle));
    const problems = [...parser.written.flatMap(problemsIn), ...(styles.isErr() ? styles.error : [])].sort(byLine);
    if (styles.isErr() || problems.length > 0) {
      return err(problems);
    }
    for (const { text, css } of styles.value) {
      text.value = css;
    }
    if (site !== null) {
      for (const attribute of nodes.filter(defaultTreeAdapter.isElementNode).flatMap((element) => element.attrs)) {
        if (DESTINATION_ATTRIBUTES.includes(attribute.name) && isPortalPath(attribute.value)) {
          attribute.value = site.pathOf(asRead(attribute.value));
        }
      }
    }
    const changes = [
      ...parser.written
        .filter(({ name }) => name === 'link')
        .map(({ line }): HtmlChange => ({ kind: 'linkDropped', line })),
      ...styles.value.flatMap((style) => style.changes)
    ].sort(byLine);
    const links = parser.written
      .filter(({ name }) => name !== 'link')
      .flatMap(({ attributes }) => attributes)
      .filter(({ name, value }) => DESTINATION_ATTRIBUTES.includes(name) && isPortalPath(value))
      .map(({ line, value }) => ({ line, address: asRead(value) }));
    return ok(new CustomHtml(serialize(fragment, { treeAdapter: WITHOUT_LINKS }), changes, links));
  }

  /**
   * The HTML written back out, with every tag left open closed, as an open `<style>` or comment in the footer would
   * otherwise swallow the page's scripts after it, and with what `changes()` lists left out or changed.
   */
  public toString(): string {
    return this.markup;
  }

  /** What the build left out of, or changed in, what the file shows, in the order written, for the warnings. */
  public changes(): HtmlChange[] {
    return this.changed;
  }

  /** The links and forms into the portal, in the order written, for the source to judge once its pages are known. */
  public portalLinks(): PortalLink[] {
    return this.links;
  }
}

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
  if (isPageTag(name)) {
    problems.push({ kind: 'pageTag', line, tag: name });
  }
  if (name === 'plaintext') {
    problems.push({ kind: 'plaintext', line });
  }
  for (const attribute of attributes) {
    if (attribute.name.startsWith('on')) {
      problems.push({ kind: 'eventAttribute', line: attribute.line, attribute: attribute.name });
    } else if (attribute.name === 'srcdoc') {
      problems.push({ kind: 'srcdoc', line: attribute.line });
    } else if (ADDRESS_ATTRIBUTES.includes(attribute.name) && isJavascriptAddress(attribute.value)) {
      problems.push({ kind: 'javascriptAddress', line: attribute.line, attribute: attribute.name });
    } else if (
      DESTINATION_ATTRIBUTES.includes(attribute.name) &&
      // A `<link>` is left out, and a `<base>` refused already.
      name !== 'link' &&
      name !== 'base' &&
      isRelativeAddress(attribute.value)
    ) {
      problems.push({ kind: 'relativeAddress', line: attribute.line, address: asRead(attribute.value) });
    }
  }
  return problems;
}

const isPageTag = (name: string): name is PageTag => (PAGE_TAGS as readonly string[]).includes(name);

const byLine = (a: { line: number }, b: { line: number }): number => a.line - b.line;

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
}

function readStyle(text: DefaultTreeAdapterTypes.TextNode): Result<ShownStyle, HtmlProblem> {
  // postcss counts lines from the start of the block; the customer counts them from the start of the file.
  const lineInFile = (line = 1): number => (text.sourceCodeLocation?.startLine ?? 1) + line - 1;
  return readCss(text.value)
    .mapErr((error): HtmlProblem => ({ kind: 'unreadableCss', line: lineInFile(error.line), reason: error.reason }))
    .map((root) => {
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
      return { text, css: root.toString(), changes };
    });
}

// The mode wrapper `shadowContent()` in the portal template puts the customer's HTML in. It has no box, so page layout
// such as `height: 100%` or `overflow-x: hidden` does nothing on it, where on `:host` it would stretch the part or cut
// its menus; it passes variables, the font and the colour down, and carries `.dark` and `data-theme`.
const WRAPPER = ':host > [data-theme]';

const isPageNode = (node: selectorParser.Node): boolean =>
  (node.type === 'tag' && /^(html|body)$/i.test(node.value)) || (node.type === 'pseudo' && /^:root$/i.test(node.value));

// A selector list it cannot read is left as written.
const parseSelectors = Result.fromThrowable((selectors: string) =>
  selectorParser().astSync(selectors, { lossless: true })
);

/**
 * A selector list with each selector that starts at the page aimed at the wrapper instead: the compounds that name
 * `:root`, `html` or `body` become one, keeping what else they say, such as `.dark`. `onThePage` is those of them that
 * style the page itself, as written.
 */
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

const isJavascriptAddress = (value: string): boolean => asRead(value).toLowerCase().startsWith('javascript:');

// One leading slash; a browser reads `\` as `/` in a web address, and two as the start of another host's.
const isPortalPath = (value: string): boolean => /^[/\\](?![/\\])/.test(asRead(value));

// Empty, `#…` and `?…` are this page by design, and a scheme or a leading slash reads the same from every page.
const isRelativeAddress = (value: string): boolean => {
  const address = asRead(value);
  return address !== '' && !/^([/\\#?]|[a-z][a-z\d+.-]*:)/i.test(address);
};
