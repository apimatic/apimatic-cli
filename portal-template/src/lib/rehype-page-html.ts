import styleToJs from 'style-to-js';

interface HastNode {
  type: string;
  tagName?: string;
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

/**
 * A script in any namespace, and a `<base>`. A head tag too, unless React leaves it in place: an SVG's `<title>`,
 * or one that carries `itemprop`.
 */
function isLeftOut(node: HastNode, inSvg: boolean): boolean {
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

/** A `style` that is not CSS, by the parser MDX reads it with next: it stops the build there. */
function isUnreadStyle(name: string, value: unknown): boolean {
  if (name !== 'style' || typeof value !== 'string') {
    return false;
  }
  try {
    styleToJs(value, { reactCompat: true });
    return false;
  } catch {
    return true;
  }
}

/**
 * Leaves out of a page's HTML what a portal page cannot hold, once `rehype-raw` has made elements of it: a script,
 * which would run on a first load and never after a page change; a `<base>`, which moves every address on the page;
 * what React takes to the head; an inline handler; and a `style` that is not CSS.
 */
export function rehypePageHtml() {
  const visit = (node: HastNode, inSvg: boolean): void => {
    if (node.children === undefined) {
      return;
    }
    node.children = node.children.filter((child) => !isLeftOut(child, inSvg));
    for (const child of node.children) {
      if (child.type === 'element' && child.properties !== undefined) {
        const kept = Object.entries(child.properties).filter(
          ([name, value]) => !isHandler(name) && !isUnreadStyle(name, value)
        );
        child.properties = Object.fromEntries(
          child.tagName === 'input' ? kept.map(([name, value]) => [INPUT_DEFAULTS.get(name) ?? name, value]) : kept
        );
      }
      visit(child, inSvg || child.tagName === 'svg');
    }
  };
  return (page: HastNode): void => visit(page, false);
}
