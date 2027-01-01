import { underBase } from './base-path';
import { styleObject } from './inline-style';

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** React moves each into the document's head, where a page's own would stand in for the portal's. */
const HEAD_TAGS = new Set(['title', 'meta', 'link']);

/** As written, React holds a field at its first value for good; as its default, the reader can change it. */
const INPUT_DEFAULTS = new Map([
  ['value', 'defaultValue'],
  ['checked', 'defaultChecked']
]);

/** Each names a file its element shows. One named from the site's root is in the static directory, under the portal's path. */
const FILE_ATTRIBUTES = new Set(['src', 'poster']);

/**
 * A comment, which MDX writes as one of JavaScript's: text that ends such a comment inside it stops the build. A script
 * in any namespace, and a `<base>`. A head tag too, unless React leaves it in place: an SVG's `<title>`, or one that
 * carries `itemprop`.
 */
function isLeftOut(node: HastNode, inSvg: boolean): boolean {
  if (node.type === 'comment') {
    return true;
  }
  if (node.type !== 'element' || node.tagName === undefined) {
    return false;
  }
  if (node.tagName === 'script' || node.tagName === 'base') {
    return true;
  }
  const isSvgTitle = inSvg && node.tagName === 'title';
  return HEAD_TAGS.has(node.tagName) && !isSvgTitle && node.properties?.itemProp === undefined;
}

/** A handler is `on` and letters alone, as in a header or footer file: React refuses its text for a listener. */
function isHandler(name: string): boolean {
  const afterOn = name.slice(0, 2).toLowerCase() === 'on' ? name.slice(2) : '';
  return afterOn !== '' && [...afterOn].every((character) => character.toLowerCase() !== character.toUpperCase());
}

/** A `style` as MDX would read it next, where one that is not CSS stops the build: that one is left out. */
function shownStyle(style: string): [string, unknown][] {
  try {
    return [['style', styleObject(style)]];
  } catch {
    return [];
  }
}

/**
 * An element's attributes as a portal page can hold them. A handler is left out, and a `ref`, which React takes for
 * its own and throws on.
 */
function shownProperties({ tagName, properties = {} }: HastNode, base: string): Record<string, unknown> {
  const shown = Object.entries(properties).flatMap(([name, value]): [string, unknown][] => {
    if (isHandler(name) || name === 'ref') {
      return [];
    }
    if (name === 'style' && typeof value === 'string') {
      return shownStyle(value);
    }
    if (FILE_ATTRIBUTES.has(name) && typeof value === 'string') {
      return [[name, underBase(value, base)]];
    }
    return [[tagName === 'input' ? (INPUT_DEFAULTS.get(name) ?? name) : name, value]];
  });
  return Object.fromEntries(shown);
}

/** An `<a>` with no `href` marks a place. As a link the portal gives it an address, and a heading is a link already. */
function asPlaceMark(anchor: HastNode): void {
  const { name, ...rest } = anchor.properties ?? {};
  const id = rest.id ?? name;
  anchor.tagName = 'span';
  anchor.properties = id === undefined ? rest : { ...rest, id };
}

/** The highlighter reads the text of a code block alone, so a line break written as `<br>` is one of the text's. */
function withLineBreaks(node: HastNode): HastNode {
  if (node.tagName === 'br') {
    return { type: 'text', value: '\n' };
  }
  return node.children === undefined ? node : { ...node, children: node.children.map(withLineBreaks) };
}

/**
 * Fits a page's HTML to a portal page, once `rehype-raw` has made elements of it. Left out: a comment; a script, which
 * would run on a first load and never after a page change; a `<base>`, which moves every address on the page; what
 * React takes to the head; an inline handler and a `ref`; and a `style` that is not CSS. An address from the site's
 * root gets the portal's path, a place mark is written as a `<span>`, and a code block's `<br>` as a line break.
 */
export function rehypePageHtml({ base }: { base: string }) {
  const visit = (node: HastNode, inSvg: boolean): void => {
    if (node.children === undefined) {
      return;
    }
    node.children = node.children.filter((child) => !isLeftOut(child, inSvg));
    for (const child of node.children) {
      if (child.type === 'element' && child.properties !== undefined) {
        child.properties = shownProperties(child, base);
        if (child.tagName === 'a' && !inSvg && child.properties.href === undefined) {
          asPlaceMark(child);
        }
        if (child.tagName === 'code' && node.tagName === 'pre') {
          child.children = child.children?.map(withLineBreaks);
        }
      }
      visit(child, inSvg || child.tagName === 'svg');
    }
  };
  return (page: HastNode): void => visit(page, false);
}
