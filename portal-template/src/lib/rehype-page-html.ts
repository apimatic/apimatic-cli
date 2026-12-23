interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** React moves each into the document's head, where a page's own would stand in for the portal's. */
const HEAD_TAGS = new Set(['title', 'meta', 'link']);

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

/**
 * Leaves out of a page's HTML what a portal page cannot hold, once `rehype-raw` has made elements of it: a script,
 * which would run on a first load and never after a page change; a `<base>`, which moves every address on the page;
 * and what React takes to the head.
 */
export function rehypePageHtml() {
  const visit = (node: HastNode, inSvg: boolean): void => {
    if (node.children === undefined) {
      return;
    }
    node.children = node.children.filter((child) => !isLeftOut(child, inSvg));
    for (const child of node.children) {
      visit(child, inSvg || child.tagName === 'svg');
    }
  };
  return (page: HastNode): void => visit(page, false);
}
