import { expect } from 'chai';
import rehypeRaw from 'rehype-raw';
import { MDX_NODE_TYPES } from '../../portal-template/src/lib/mdx-node-types';
import { rehypeWrittenHtml } from '../../portal-template/src/lib/rehype-written-html';

describe("the HTML of an author's page as it is written", () => {
  interface Node {
    type: string;
    tagName?: string;
    value?: string;
    properties?: Record<string, unknown>;
    children?: Node[];
  }

  const html = (value: string): Node => ({ type: 'raw', value });

  /** The HTML once the step has run, as `rehype-raw` is handed it next. */
  const written = (value: string): string | undefined => {
    const page: Node = { type: 'root', children: [html(value)] };
    rehypeWrittenHtml()(page);
    return page.children?.[0].value;
  };

  /** The page once `rehype-raw` has read what the step wrote. */
  const shown = (value: string): Node => {
    const page: Node = { type: 'root', children: [html(value)] };
    rehypeWrittenHtml()(page);
    return rehypeRaw({ passThrough: MDX_NODE_TYPES })(page as never, { path: 'page.md' } as never) as Node;
  };

  const all = (node: Node): Node[] => [node, ...(node.children ?? []).flatMap(all)];
  const tags = (page: Node): string[] => all(page).flatMap(({ tagName }) => (tagName === undefined ? [] : [tagName]));
  const textOf = (page: Node): string =>
    all(page)
      .map(({ type, value }) => (type === 'text' ? value : ''))
      .join('');

  // React refuses such a name for a tag, and the page would not render on the server.
  it('writes text in angle brackets that is no tag as the text it is, with its letters as written', () => {
    const page = shown('<p>Contact Jane <jane@example.com>, or see <code>Map<String, Item></code>.</p>');

    expect(tags(page)).to.deep.equal(['p', 'code']);
    expect(textOf(page)).to.equal('Contact Jane <jane@example.com>, or see Map<String, Item>.');
  });

  // `rehype-raw` would read the first as a tag named `https:`, and the second as a `<com>` with two classes.
  it('writes an address or a dotted name in angle brackets as text too', () => {
    const page = shown('<p>See <https://example.com/docs>, or List<com.example.Item>.</p>');

    expect(tags(page)).to.deep.equal(['p']);
    expect(textOf(page)).to.equal('See <https://example.com/docs>, or List<com.example.Item>.');
  });

  it('keeps a tag whose name React takes, whatever it is', () => {
    const page = '<p>Word wrote <o:p>one</o:p>, and <my_tag>two</my_tag> <x-y>three</x-y> <h7>four</h7>.</p>';

    expect(written(page)).to.equal(page);
  });

  it('leaves what only looks like a tag where the parser reads none', () => {
    const page = '<a title="see <jane@example.com>">Jane</a><!-- <b@c> --><style>a<b@c>{}</style>';

    expect(written(page)).to.equal(page);
  });

  // The highlighter stops the build over a language it has no grammar for.
  it('takes the name of a language the portal does not highlight off a pasted code block', () => {
    expect(written('<pre><code class="language-curl">curl x</code></pre>')).to.equal('<pre><code >curl x</code></pre>');
    expect(written('<pre><code class="sample language-curl wide">curl x</code></pre>')).to.equal(
      '<pre><code class="sample wide">curl x</code></pre>'
    );
  });

  it('keeps the name of a language it highlights, one it shows as plain text, and a class that names none', () => {
    const page =
      '<pre><code class="language-bash">ls</code></pre><pre><code class="language-text">plain</code></pre>' +
      '<pre><code class="hljs">x</code></pre><p class="language-curl">not a code block</p>';

    expect(written(page)).to.equal(page);
  });

  // In a sentence each tag is a piece of its own, and the `<pre>` is the piece before the `<code>`.
  it('takes it off a <code> that stands alone in its piece of HTML', () => {
    expect(written('<code class="language-curl">')).to.equal('<code >');
  });

  it('leaves the rest of the page as it is', () => {
    const paragraph: Node = {
      type: 'element',
      tagName: 'p',
      children: [{ type: 'text', value: '<jane@example.com>' }]
    };
    const page: Node = { type: 'root', children: [paragraph] };

    rehypeWrittenHtml()(page);

    expect(page.children).to.deep.equal([
      { type: 'element', tagName: 'p', children: [{ type: 'text', value: '<jane@example.com>' }] }
    ]);
  });
});
