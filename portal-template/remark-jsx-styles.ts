import styleToJs from 'style-to-js';

/** An mdast node, as far as a `style` written on a tag of an `.mdx` page goes. */
interface MarkdownNode {
  type: string;
  attributes?: JsxAttribute[];
  position?: unknown;
  children?: MarkdownNode[];
}

interface JsxAttribute {
  type: string;
  name?: string;
  value?: unknown;
}

/** Writes a `style` given as text, as HTML has it, as the object React takes: given the text, the page throws when it renders. */
export function remarkJsxStyles() {
  return (tree: MarkdownNode, file: { fail(reason: string, place?: unknown): never }) => {
    const visit = (node: MarkdownNode): void => {
      const style =
        node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement'
          ? node.attributes?.find(({ type, name }) => type === 'mdxJsxAttribute' && name === 'style')
          : undefined;
      if (typeof style?.value === 'string') {
        style.value = expressionOf(readStyle(style.value, node, file));
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

/** Read as an `.md` page's is, by the parser MDX gives a raw tag's `style` to. */
function readStyle(
  style: string,
  node: MarkdownNode,
  file: { fail(reason: string, place?: unknown): never }
): Record<string, string> {
  try {
    return styleToJs(style, { reactCompat: true });
  } catch (error) {
    const reason = error instanceof Error && 'reason' in error ? String(error.reason) : String(error);
    return file.fail(`The style "${style}" is not valid CSS: ${reason}.`, node.position);
  }
}

function expressionOf(style: Record<string, string>) {
  const properties = Object.entries(style).map(([name, value]) => ({
    type: 'Property',
    kind: 'init',
    method: false,
    shorthand: false,
    computed: false,
    key: { type: 'Literal', value: name },
    value: { type: 'Literal', value }
  }));
  return {
    type: 'mdxJsxAttributeValueExpression',
    value: JSON.stringify(style),
    data: {
      estree: {
        type: 'Program',
        sourceType: 'module',
        body: [{ type: 'ExpressionStatement', expression: { type: 'ObjectExpression', properties } }]
      }
    }
  };
}
