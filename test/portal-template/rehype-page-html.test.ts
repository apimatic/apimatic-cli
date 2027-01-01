import { expect } from 'chai';
import rehypeRaw from 'rehype-raw';
import { MDX_NODE_TYPES } from '../../portal-template/src/lib/mdx-node-types';
import { rehypePageHtml } from '../../portal-template/src/lib/rehype-page-html';

describe("the HTML of an author's page", () => {
  interface Node {
    type: string;
    tagName?: string;
    name?: string;
    value?: string;
    properties?: Record<string, unknown>;
    children?: Node[];
  }

  const html = (value: string): Node => ({ type: 'raw', value });

  /** The page once the steps have run as the authors' collection runs them: `rehype-raw`, then this one. */
  const shownUnder = (base: string, ...written: Node[]): Node => {
    const page: Node = { type: 'root', children: written };
    const raw = rehypeRaw({ passThrough: MDX_NODE_TYPES })(page as never, { path: 'page.md' } as never) as Node;
    rehypePageHtml({ base })(raw);
    return raw;
  };

  const shown = (...written: Node[]): Node => shownUnder('/', ...written);

  const all = (node: Node): Node[] => [node, ...(node.children ?? []).flatMap(all)];
  const tags = (page: Node): string[] => all(page).flatMap(({ tagName }) => (tagName === undefined ? [] : [tagName]));
  const propertiesOf = (page: Node, tagName: string) => all(page).find((node) => node.tagName === tagName)?.properties;

  it('keeps an element as written, with its attributes', () => {
    const page = shown(
      html('<details data-track="faq_opened" data-track-section="billing"><summary>Refunds</summary></details>')
    );

    expect(tags(page)).to.deep.equal(['details', 'summary']);
    expect(propertiesOf(page, 'details')).to.deep.equal({ dataTrack: 'faq_opened', dataTrackSection: 'billing' });
  });

  // It would run on a first load and never after a page change, so a page cannot rely on it.
  it('leaves out a script, written in the page or loaded from a file, and keeps what is around it', () => {
    const page = shown(
      html('<p>Before</p><script>window.pasted = 1;</script><script src="/js/a.js"></script><p>After</p>')
    );

    expect(tags(page)).to.deep.equal(['p', 'p']);
  });

  // React moves the first three into the document's head, and a browser reads every address against a `<base>`.
  it("leaves out what would stand in for the portal's own head, and a <base>", () => {
    const page = shown(
      html(
        '<title>Vendor</title><meta name="robots" content="noindex"><link rel="canonical" href="https://vendor.test/">'
      ),
      html('<base href="https://vendor.test/"><p>Kept</p>')
    );

    expect(tags(page)).to.deep.equal(['p']);
  });

  it("keeps an SVG's title, which names the drawing, and leaves out its script", () => {
    const page = shown(
      html('<svg><title>Warning</title><circle r="1"></circle><script>window.pasted = 1;</script></svg>')
    );

    expect(tags(page)).to.deep.equal(['svg', 'title', 'circle']);
  });

  it('keeps a head tag that carries itemprop, which React leaves where it is written', () => {
    const page = shown(
      html(
        '<div itemscope><meta itemprop="position" content="1"><link itemprop="url" href="https://docs.test/faq"></div>'
      )
    );

    expect(tags(page)).to.deep.equal(['div', 'meta', 'link']);
  });

  // React refuses the text of a handler for a listener, and the page would not render.
  it('leaves out an inline handler, and keeps an attribute that only starts like one', () => {
    const page = shown(
      html('<button onclick="go()" onMouseOver="glow()" only-icons="yes" data-track="cta_clicked">Go</button>')
    );

    expect(propertiesOf(page, 'button')).to.deep.equal({ 'only-icons': 'yes', dataTrack: 'cta_clicked' });
  });

  it('gives a field its value and its tick as defaults, so a reader can change them', () => {
    const page = shown(html('<input type="text" value="preset"><input type="checkbox" checked>'));
    const [text, tick] = all(page).filter(({ tagName }) => tagName === 'input');

    expect(text.properties).to.deep.equal({ type: 'text', defaultValue: 'preset' });
    expect(tick.properties).to.deep.equal({ type: 'checkbox', defaultChecked: true });
  });

  // MDX reads the style next, and stops the build over one it cannot read.
  it('leaves out a style that is not CSS, and keeps one that is', () => {
    const page = shown(html('<div style="color" class="box">Text</div><span style="color: red">Red</span>'));

    expect(propertiesOf(page, 'div')).to.deep.equal({ className: ['box'] });
    expect(propertiesOf(page, 'span')).to.deep.equal({ style: { color: 'red' } });
  });

  // In the browser React sets each property by assignment, which refuses a value with `!important`.
  it('writes a style without its !important, so it is the same after a page change', () => {
    const page = shown(html('<p style="color: red !important; margin: 0 ! IMPORTANT; --gap: 4px">Red</p>'));

    expect(propertiesOf(page, 'p')).to.deep.equal({ style: { color: 'red', margin: '0', '--gap': '4px' } });
  });

  // MDX writes a comment as one of JavaScript's, which this one's text would end early.
  it('leaves out a comment', () => {
    const page = shown(html('<p>Before</p><!-- see docs/**/*.md for more --><p>After</p>'));

    expect(all(page).map(({ type }) => type)).to.deep.equal(['root', 'element', 'text', 'element', 'text']);
  });

  // React takes `ref` for its own and throws on its text when the page renders in the browser.
  it('leaves out a ref, and keeps the attribute it is often a slip for', () => {
    const page = shown(html('<a href="https://example.com" ref="nofollow" rel="external">A link</a>'));

    expect(propertiesOf(page, 'a')).to.deep.equal({ href: 'https://example.com', rel: ['external'] });
  });

  // The portal's link would give it the address `#`, and inside a heading, which is a link, the page would not hydrate.
  it('writes an <a> with no href as a <span> that its name still finds, and keeps a link', () => {
    const page = shown(
      html('<h2><a name="install"></a>Install it</h2><a id="top" name="start">Top</a><a>Bare</a><a href="/x">Link</a>'),
      html('<svg><a><circle r="1"></circle></a></svg>')
    );
    const spans = all(page).filter(({ tagName }) => tagName === 'span');

    expect(tags(page)).to.deep.equal(['h2', 'span', 'span', 'span', 'a', 'svg', 'a', 'circle']);
    expect(spans.map(({ properties }) => properties)).to.deep.equal([{ id: 'install' }, { id: 'top' }, {}]);
  });

  // The highlighter reads the text of a code block alone, and a `<br>` has none.
  it('writes a <br> in a code block as a line break, and keeps one anywhere else', () => {
    const page = shown(
      html('<pre><code class="language-bash">npm install calc<br>npm <b>start<br>now</b></code></pre>'),
      html('<pre>one<br>two</pre><p>Line<br>two and <code>a<br>b</code></p>')
    );
    const [block] = all(page).filter(({ tagName }) => tagName === 'code');
    const textOf = (node: Node): string => node.value ?? (node.children ?? []).map(textOf).join('');

    expect(textOf(block)).to.equal('npm install calc\nnpm start\nnow');
    expect(tags(page).filter((tagName) => tagName === 'br')).to.have.length(3);
  });

  // The host serves the static directory under the portal's path, as it serves the pages.
  it("puts the portal's path in front of a file's address that starts at the site's root", () => {
    const written = html(
      '<img src="/images/a.png" alt=""><video src="/clips/a.mp4" poster="/clips/a.png"></video>' +
        '<img src="https://cdn.test/a.png" alt=""><img src="//cdn.test/a.png" alt=""><img src="./a.png" alt="">'
    );
    const addresses = (page: Node) =>
      all(page).flatMap(({ properties }) => [properties?.src, properties?.poster].filter((address) => address));

    expect(addresses(shownUnder('/api/', written))).to.deep.equal([
      '/api/images/a.png',
      '/api/clips/a.mp4',
      '/api/clips/a.png',
      'https://cdn.test/a.png',
      '//cdn.test/a.png',
      './a.png'
    ]);
    expect(addresses(shown(written))[0]).to.equal('/images/a.png');
  });

  it("leaves an .mdx page's own tags to its author", () => {
    const script: Node = { type: 'mdxJsxFlowElement', name: 'script', children: [] };

    expect(shown(script).children).to.deep.equal([script]);
  });
});
