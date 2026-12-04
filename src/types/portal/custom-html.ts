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

const PAGE_TAGS = ['html', 'head', 'body', 'meta', 'title', 'base'] as const;

/** A tag of a whole page, which a header or footer file, being a piece of one, may not hold. */
export type PageTag = (typeof PAGE_TAGS)[number];

/** Something in a header or footer file that fails the build, with the line it is written on. */
export type HtmlProblem =
  // In any namespace: one inside an inline `<svg>` runs as well.
  | { kind: 'script'; line: number }
  // `attribute` in lower case, as the browser reads it.
  | { kind: 'eventAttribute'; line: number; attribute: string }
  | { kind: 'javascriptAddress'; line: number; attribute: string }
  | { kind: 'pageTag'; line: number; tag: PageTag }
  // No end tag closes one, so everything after it on the page, the page's scripts included, would be text.
  | { kind: 'plaintext'; line: number }
  // CSS in a `<style>` block, with postcss's reason, such as 'Missed semicolon'. Most of these make a browser drop a
  // declaration or a rule without a word.
  | { kind: 'unreadableCss'; line: number; reason: string };

/** Something the build left out of what a header or footer file shows, with the line it is written on. */
export type HtmlChange =
  // Every one, not only a font service's, so there is no list of hosts to keep: a site stylesheet dropped leaves the
  // part unstyled, which is seen at once.
  | { kind: 'linkDropped'; line: number }
  // As a `<link>` is, being the same thing written in CSS.
  | { kind: 'importDropped'; line: number };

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

/** The HTML of a header or footer file, as the portal shows it. */
export class CustomHtml {
  private constructor(private readonly markup: string, private readonly changed: HtmlChange[]) {}

  /** The HTML to show, or every problem it holds, in the order written. */
  public static parse(contents: string): Result<CustomHtml, HtmlProblem[]> {
    // In a `div`, as the shadow root's mode wrapper holds it: a stray `</div>` is dropped rather than closing the wrapper.
    const wrapper = defaultTreeAdapter.createElement('div', html.NS.HTML, []);
    // `new this` in parse5 makes the parser one of ours.
    const parser = StartTagRecorder.getFragmentParser<DefaultTreeAdapterMap>(wrapper, {
      sourceCodeLocationInfo: true
    }) as StartTagRecorder;
    parser.tokenizer.write(contents, true);
    const fragment = parser.getFragment();
    const styles = Result.combineWithAllErrors(styleTextsIn(fragment).map(readStyle));
    const problems = [...parser.written.flatMap(problemsIn), ...(styles.isErr() ? styles.error : [])].sort(byLine);
    if (styles.isErr() || problems.length > 0) {
      return err(problems);
    }
    for (const { text, css } of styles.value) {
      text.value = css;
    }
    const changes = [
      ...parser.written
        .filter(({ name }) => name === 'link')
        .map(({ line }): HtmlChange => ({ kind: 'linkDropped', line })),
      ...styles.value.flatMap((style) => style.changes)
    ].sort(byLine);
    return ok(new CustomHtml(serialize(fragment, { treeAdapter: WITHOUT_LINKS }), changes));
  }

  /**
   * The HTML written back out, with every tag left open closed, as an open `<style>` or comment in the footer would
   * otherwise swallow the page's scripts after it, and without what `changes()` lists.
   */
  public toString(): string {
    return this.markup;
  }

  /** What the build left out of what the file shows, in the order written, for the warnings. */
  public changes(): HtmlChange[] {
    return this.changed;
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
    } else if (ADDRESS_ATTRIBUTES.includes(attribute.name) && isJavascriptAddress(attribute.value)) {
      problems.push({ kind: 'javascriptAddress', line: attribute.line, attribute: attribute.name });
    }
  }
  return problems;
}

const isPageTag = (name: string): name is PageTag => (PAGE_TAGS as readonly string[]).includes(name);

const byLine = (a: { line: number }, b: { line: number }): number => a.line - b.line;

/** The text of every `<style>` block, in a `<template>` and an inline `<svg>` as well. */
function styleTextsIn(node: DefaultTreeAdapterTypes.Node): DefaultTreeAdapterTypes.TextNode[] {
  if (!('childNodes' in node)) {
    return [];
  }
  if (defaultTreeAdapter.isElementNode(node) && node.tagName === 'style') {
    return node.childNodes.filter(defaultTreeAdapter.isTextNode);
  }
  // parse5 gives only an HTML `<template>` content of its own.
  const children = 'content' in node ? node.content.childNodes : node.childNodes;
  return children.flatMap(styleTextsIn);
}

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
      return { text, css: root.toString(), changes };
    });
}

/** As a browser reads an address: tabs and line breaks dropped, then spaces and control characters before it. */
function isJavascriptAddress(value: string): boolean {
  const address = value.replace(/[\t\n\r]/g, '');
  let start = 0;
  while (address.charCodeAt(start) <= 0x20) {
    start += 1;
  }
  return address.slice(start).toLowerCase().startsWith('javascript:');
}
