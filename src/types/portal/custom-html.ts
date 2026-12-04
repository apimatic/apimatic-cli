import { err, ok, Result } from 'neverthrow';
import { defaultTreeAdapter, DefaultTreeAdapterMap, html, Parser, serialize, Token, TreeAdapter } from 'parse5';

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
  | { kind: 'plaintext'; line: number };

/** Something the build left out of what a header or footer file shows, with the line it is written on. */
export type HtmlChange =
  // Every one, not only a font service's, so there is no list of hosts to keep: a site stylesheet dropped leaves the
  // part unstyled, which is seen at once.
  { kind: 'linkDropped'; line: number };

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
    const problems = parser.written.flatMap(problemsIn);
    if (problems.length > 0) {
      return err(problems);
    }
    const changes = parser.written
      .filter(({ name }) => name === 'link')
      .map(({ line }): HtmlChange => ({ kind: 'linkDropped', line }));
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

/** As a browser reads an address: tabs and line breaks dropped, then spaces and control characters before it. */
function isJavascriptAddress(value: string): boolean {
  const address = value.replace(/[\t\n\r]/g, '');
  let start = 0;
  while (address.charCodeAt(start) <= 0x20) {
    start += 1;
  }
  return address.slice(start).toLowerCase().startsWith('javascript:');
}
