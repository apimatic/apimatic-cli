import { expect } from 'chai';
import { frontmatter } from 'fumadocs-core/content/md/frontmatter';
import { pageSchema } from 'fumadocs-core/source/schema';
import { FileName } from '../../../src/types/file/fileName';
import { parsePage, parseSnippet } from '../../../src/types/portal/page';

describe('parsePage', () => {
  const page = (markdown: string, name = 'page.md') => parsePage(markdown, new FileName(name), `content/${name}`);

  describe('the front matter', () => {
    const title = async (markdown: string) => (await page(markdown)).frontMatter.map(({ title }) => title);

    it('reads the title from the front matter', async () => {
      expect((await title('---\ntitle: Learn the API\ndescription: More\n---\n\n# Body'))._unsafeUnwrap()).to.equal(
        'Learn the API'
      );
    });

    it('reads front matter written with Windows line endings', async () => {
      expect((await title('---\r\ntitle: Learn\r\n---\r\nBody'))._unsafeUnwrap()).to.equal('Learn');
    });

    // The build's own parser, which does not need a line break after the closing marker.
    it('reads front matter whose closing marker the body follows on the same line', async () => {
      expect((await title('---\ntitle: Learn\n--- \nBody'))._unsafeUnwrap()).to.equal('Learn');
    });

    for (const [description, markdown, error] of [
      ['no front matter', '# Learn the API', 'content/page.md has no front matter, which is where its title goes.'],
      [
        'front matter that is not at the top',
        '\n---\ntitle: Learn\n---\n',
        'content/page.md has no front matter, which is where its title goes.'
      ],
      [
        'front matter with no title',
        '---\ndescription: More\n---\n',
        "content/page.md has no 'title' in its front matter."
      ],
      ['a title left blank', '---\ntitle:\n---\n', "content/page.md: 'title' must not be empty."],
      [
        'a title that is a number',
        '---\ntitle: 404\n---\n',
        "content/page.md: 'title' must be text. Put it in quotes if it looks like a number or true or false."
      ],
      ['an empty title', '---\ntitle: "  "\n---\n', "content/page.md: 'title' must not be empty."],
      [
        'a description that is not text',
        '---\ntitle: Learn\ndescription: [a, b]\n---\n',
        "content/page.md: 'description' must be text."
      ],
      [
        'a full setting that is not a boolean',
        '---\ntitle: Learn\nfull: "yes"\n---\n',
        "content/page.md: 'full' must be true or false."
      ]
    ]) {
      it(`refuses ${description}`, async () => {
        expect((await title(markdown))._unsafeUnwrapErr()).to.deep.equal([error]);
      });
    }

    it('says where front matter that is not YAML goes wrong', async () => {
      const [error] = (await title('---\ntitle: "unclosed\n---\n'))._unsafeUnwrapErr();

      expect(error).to.match(/^content\/page\.md: its front matter is not valid YAML\. \S/);
      expect(error).to.not.contain('\n');
    });

    it('reports every field the build would refuse at once', async () => {
      expect((await title('---\ntitle: true\nicon: 1\n---\n'))._unsafeUnwrapErr()).to.have.lengthOf(2);
    });

    it('reports a missing title along with the other fields', async () => {
      const errors = (await title('---\nicon: 1\n---\n'))._unsafeUnwrapErr();

      expect(errors).to.have.members([
        "content/page.md has no 'title' in its front matter.",
        "content/page.md: 'icon' must be text."
      ]);
    });

    // The field fumadocs-openapi writes, which no page of the user's should carry.
    it('passes on the schema’s own words for a field it has none of its own for', async () => {
      expect((await title('---\ntitle: Learn\n_openapi: 3\n---\n'))._unsafeUnwrapErr()).to.deep.equal([
        "content/page.md: '_openapi': Invalid input: expected record, received number."
      ]);
    });

    // The build validates each page against Fumadocs' schema; beyond it, the CLI refuses only a missing or blank title.
    describe('the build’s page schema', () => {
      for (const markdown of [
        '---\ntitle:\n---\n',
        '---\ntitle: 404\n---\n',
        '---\ntitle: [a]\n---\n',
        '---\ntitle: Learn\ndescription: 1\n---\n',
        '---\ntitle: Learn\nicon: true\n---\n',
        '---\ntitle: Learn\nfull: "yes"\n---\n',
        '---\ntitle: Learn\ndescription:\n---\n',
        '---\ntitle: Learn\ndescription: More\nicon: Book\nfull: true\nother: 1\n---\n'
      ]) {
        it(`answers ${JSON.stringify(markdown)} as the schema does`, async () => {
          expect((await title(markdown)).isOk()).to.equal(pageSchema.safeParse(frontmatter(markdown).data).success);
        });
      }
    });
  });

  describe('an <include> that is not read', () => {
    const line = async (body: string, name?: string) => (await page(`---\ntitle: A\n---\n${body}`, name)).unreadInclude;

    it('is the first of a .md page, by its line', async () => {
      expect(await line('\nText.\n\n<include>./_a.mdx</include>\n\n<include>./_b.mdx</include>\n')).to.equal(7);
      expect(await line('- See <include cwd>content/_a.mdx</include>.\n')).to.equal(4);
      expect(await line('<div>\n\n</div>\n\n<div>\n  <include>./_a.mdx</include>\n</div>\n')).to.equal(9);
    });

    it('is none in an .mdx page, in code or in a comment', async () => {
      expect(await line('<include>./_a.mdx</include>\n', 'page.mdx')).to.be.undefined;
      expect(await line('`<include>` and:\n\n```\n<include>./_a.mdx</include>\n```\n')).to.be.undefined;
      expect(await line('<!--\n<include>./_a.mdx</include>\n-->\n')).to.be.undefined;
    });
  });

  describe('the images', () => {
    const images = async (markdown: string, name?: string) => (await page(markdown, name)).images;

    it('says where the build reads each image from, decoded and without its query or fragment', async () => {
      expect(await images('![a](/images/a%20b.png?v=1)\n\n![b](../shared/b.png#x)\n')).to.deep.equal([
        { url: '/images/a%20b.png?v=1', line: 1, from: 'static', path: 'images/a b.png' },
        { url: '../shared/b.png#x', line: 3, from: 'page', path: '../shared/b.png' }
      ]);
    });

    it('counts the lines of the front matter it leaves out', async () => {
      expect((await images('---\ntitle: Home\n---\n\n![a](/a.png)\n')).map(({ line }) => line)).to.deep.equal([5]);
    });

    // The front matter check reports the first; the build reports the second.
    it('finds nothing in a page that does not parse, rather than throwing', async () => {
      expect(await images('---\ntitle: [unclosed\n---\n![a](/a.png)\n')).to.deep.equal([]);
      expect(await images('<Callout>\n\n![a](/a.png)\n', 'page.mdx')).to.deep.equal([]);
    });

    // An address and a folder are left to the browser, and so is a reference with no definition, which is text.
    it('leaves out what the build does not import', async () => {
      const markdown =
        '![a][nowhere]\n\n![b](https://example.com/b.png)\n\n![c](//cdn.example.com/c.png)\n\n' +
        '![d](data:image/png;base64,AA)\n\n![e](/images/)\n\n![f]()\n\n![g][remote]\n\n[remote]: https://example.com/g.png\n';

      expect(await images(markdown)).to.deep.equal([]);
    });

    // The template writes each as an inline image before the build imports it.
    it('reads a reference-style image from the first definition of its label, at the reference', async () => {
      const markdown = 'Intro.\n\n![a][Logo]\n\n[logo]: /images/logo.png "Logo"\n[logo]: /images/other.png\n';

      expect(await images(markdown)).to.deep.equal([
        { url: '/images/logo.png', line: 3, from: 'static', path: 'images/logo.png' }
      ]);
    });

    it('reads a .md page as Markdown, where a tag is HTML and an image after it still counts', async () => {
      const found = await images('<div>\n\n![a](/a.png)\n\n</div>\n\nA { brace }\n');

      expect(found.map(({ path }) => path)).to.deep.equal(['a.png']);
    });

    it('reads an .mdx page as MDX, where an image inside a component is still an image', async () => {
      const found = await images('<Callout>\n\n![a](/a.png)\n\n</Callout>\n', 'page.mdx');

      expect(found.map(({ path, line }) => [path, line])).to.deep.equal([['a.png', 3]]);
    });

    it('reads the src of an <img> in an .mdx page, in a line of text or a component too', async () => {
      const mdx =
        '<img src="/images/a%20b.png?v=1" width="200" />\n\nInline <img src="./b.png" /> here.\n\n' +
        '<Card>\n  <img alt="C" src="../c.png" />\n</Card>\n';

      expect(await images(mdx, 'page.mdx')).to.deep.equal([
        { url: '/images/a%20b.png?v=1', line: 1, from: 'static', path: 'images/a b.png' },
        { url: './b.png', line: 3, from: 'page', path: './b.png' },
        { url: '../c.png', line: 6, from: 'page', path: '../c.png' }
      ]);
    });

    // The build looks for the second as written, spaces and all.
    it('reads the src of an <img> without the spaces around it, and a Markdown image with them', async () => {
      expect(await images('<img src=" /images/a.png " />\n\n![b](< ./b.png >)\n', 'page.mdx')).to.deep.equal([
        { url: '/images/a.png', line: 1, from: 'static', path: 'images/a.png' },
        { url: ' ./b.png ', line: 3, from: 'page', path: ' ./b.png ' }
      ]);
    });

    it('leaves out an <img> whose src names no file or is code, and other tags', async () => {
      const mdx =
        '<img src="https://example.com/a.png" />\n\n<img src={logo} />\n\n<img alt="None" />\n\n' +
        '<Img src="./a.png" />\n\n<video src="./a.mp4" />\n';

      expect(await images(mdx, 'page.mdx')).to.deep.equal([]);
    });

    // The build shows a `.md` page's `<img>` with its address as written, and imports nothing for it.
    it('leaves out an <img> in a .md page', async () => {
      expect(await images('<img src="./a.png">\n\nInline <img src="./b.png"> here.\n')).to.deep.equal([]);
    });
  });

  describe('the HTML of a .md page', () => {
    const notices = async (markdown: string, name?: string) => (await page(markdown, name)).htmlNotices;

    it('says what the build leaves out of the page, each on its own line', async () => {
      const markdown =
        '---\ntitle: Home\n---\n\n' +
        '<title>Vendor</title>\n<meta name="robots" content="noindex">\n' +
        '<link rel="canonical" href="https://vendor.test/">\n<base href="https://vendor.test/">\n\n' +
        '<script>window.pasted = 1;</script>\n<script src="/js/a.js"></script>\n\n' +
        '<button type="button"\n  onclick="go()">Go</button>\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'headTag', line: 5, tag: 'title' },
        { kind: 'headTag', line: 6, tag: 'meta' },
        { kind: 'headTag', line: 7, tag: 'link' },
        { kind: 'headTag', line: 8, tag: 'base' },
        { kind: 'script', line: 10, loadsFile: false },
        { kind: 'script', line: 11, loadsFile: true },
        { kind: 'eventAttribute', line: 14, attribute: 'onclick' }
      ]);
    });

    // The template keeps both where they are written, as React does.
    it("leaves an SVG's title and a tag with itemprop unsaid, and still reports the SVG's script", async () => {
      const markdown =
        '<svg viewBox="0 0 1 1"><title>Warning</title><script>window.pasted = 1;</script></svg>\n\n' +
        '<div itemscope>\n<meta itemprop="position" content="1">\n<link itemprop="url" href="https://docs.test/faq">\n</div>\n';

      expect(await notices(markdown)).to.deep.equal([{ kind: 'script', line: 1, loadsFile: false }]);
    });

    it('says nothing of what the build shows as written', async () => {
      const markdown =
        '```html\n<script>go()</script>\n```\n\nAdd a `<script>` tag.\n\n<!-- <script>go()</script> -->\n\n' +
        '<style>\n.box { color: red; }\n</style>\n\n<iframe src="https://example.com" title="Demo"></iframe>\n\n' +
        'A <textarea>box</textarea> here, and <my-widget only-icons="yes">a widget</my-widget>.\n';

      expect(await notices(markdown)).to.deep.equal([]);
    });

    // Markdown reads the tag as HTML, and it takes the rest of the paragraph as its own text.
    it('says a tag named in a sentence is never closed', async () => {
      const markdown = 'Intro.\n\nAdd a <style> tag to your page.\n\nUse an <iframe> or a <textarea> here.\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'notClosed', line: 3, tag: 'style', takes: 'paragraph' },
        { kind: 'notClosed', line: 5, tag: 'iframe', takes: 'paragraph' }
      ]);
    });

    // The parser keeps each open past its paragraph, or opens it again in the next: what follows is folded, bold or gone.
    it('says which tag left open in a sentence takes the rest of the page', async () => {
      const markdown =
        'Use the <details> tag to fold a section.\n\nWrap it in <b> to make it bold.\n\n' +
        'A <template> holds markup.\n\nEach <li> is an item.\n\nGroup it in a <div> to style it.\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'notClosed', line: 1, tag: 'details', takes: 'page' },
        { kind: 'notClosed', line: 3, tag: 'b', takes: 'page' },
        { kind: 'notClosed', line: 5, tag: 'template', takes: 'page' },
        { kind: 'notClosed', line: 7, tag: 'li', takes: 'page' },
        { kind: 'notClosed', line: 9, tag: 'div', takes: 'page' }
      ]);
    });

    // A heading or a list item ends the tag as it ends, where a paragraph would not.
    it('says which takes no more than the rest of its paragraph, heading or list item', async () => {
      const markdown =
        'A <span> wraps text, and <id> stands for the id.\n\n## The <details> tag\n\n- Use <details> in an item\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'notClosed', line: 1, tag: 'span', takes: 'paragraph' },
        { kind: 'notClosed', line: 1, tag: 'id', takes: 'paragraph' },
        { kind: 'notClosed', line: 3, tag: 'details', takes: 'paragraph' },
        { kind: 'notClosed', line: 5, tag: 'details', takes: 'paragraph' }
      ]);
    });

    it('says nothing of a tag that is closed, has no end tag, or may go without one', async () => {
      const markdown =
        'A <b>closed</b> tag, a <br> break, an <img src="/a.png" alt=""> and an ' +
        '<svg viewBox="0 0 1 1"><circle r="1"/></svg> icon.\n\n' +
        'A list: <ul><li>one<li>two</ul> inline, and a <p> tag.\n';

      expect(await notices(markdown)).to.deep.equal([]);
    });

    // MDX stops the build over one, so the template leaves it out.
    it('says a style that is not CSS is left out, and nothing of one that is', async () => {
      const markdown =
        '<div style="color">Text.</div>\n\n' +
        'A <span style="color: red; margin: 0">red</span> word and a <b\n  style="bold">bold</b> one.\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'invalidStyle', line: 1, style: 'color' },
        { kind: 'invalidStyle', line: 4, style: 'bold' }
      ]);
    });

    // React refuses such a name for a tag, so the template writes the text back as text.
    it('says text in angle brackets that is no tag is shown as text, as it is written', async () => {
      const markdown =
        '<p>Contact Jane <jane@example.com>.</p>\n\n<table><tr>\n<td>Map<String, Item></td>\n</tr></table>\n\n' +
        '<p>Word wrote <o:p>one</o:p> and <my_tag>two</my_tag>.</p>\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'notATag', line: 1, text: '<jane@example.com>' },
        { kind: 'notATag', line: 4, text: '<String, Item>' }
      ]);
    });

    // The build reads the first as a tag named `https:` and the second as a `<com>` with two classes.
    it('says an address or a dotted name in angle brackets is shown as text', async () => {
      const markdown =
        '<p>See <https://example.com/docs>.</p>\n\n<table><tr><td>List<com.example.Item></td></tr></table>\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'notATag', line: 1, text: '<https://example.com/docs>' },
        { kind: 'notATag', line: 3, text: '<com.example.Item>' }
      ]);
    });

    // React takes `ref` for its own and throws on its text, which leaves the reader an error in place of the page.
    it('says a ref is left out', async () => {
      expect(await notices('<a href="https://example.com" ref="nofollow">A link</a>\n')).to.deep.equal([
        { kind: 'refAttribute', line: 1 }
      ]);
    });

    // The highlighter stops the build over one, so the template takes its name off the block.
    it('says which language of a pasted code block the portal does not highlight', async () => {
      const markdown =
        '<pre><code class="language-curl">curl x</code></pre>\n\n<pre><code class="language-bash">ls</code></pre>\n\n' +
        '<pre>\n<code\n  class="sample language-zzz language-text">x</code></pre>\n\n<p class="language-curl">Text.</p>\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'unknownLanguage', line: 1, language: 'curl' },
        { kind: 'unknownLanguage', line: 7, language: 'zzz' }
      ]);
    });

    // The build writes such an address as it is and copies no file for it, so the image does not load (apimatic-io#2403).
    it('says which address of an image or a video is relative', async () => {
      const markdown =
        '<img src="./pic.png" alt="A picture">\n\n<p><img\n  src=" shots/list.png "></p>\n\n' +
        '<video poster="../first.png"><source src="clip.mp4"></video>\n\n' +
        '<img src="/images/logo.png"> <img src="https://example.com/a.png"> <img src="//cdn.example.com/a.png">\n\n' +
        '<img src="data:image/png;base64,AAAA"> <a href="./other">Other</a> <img src="">\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'relativeAddress', line: 1, attribute: 'src', address: './pic.png' },
        { kind: 'relativeAddress', line: 4, attribute: 'src', address: 'shots/list.png' },
        { kind: 'relativeAddress', line: 6, attribute: 'poster', address: '../first.png' },
        { kind: 'relativeAddress', line: 6, attribute: 'src', address: 'clip.mp4' }
      ]);
    });

    // Neither holds HTML, so the rest of the paragraph is read as its text and left out with it.
    it('says a script or a title named in a sentence is left out, and takes the rest of its paragraph', async () => {
      expect(await notices('Add a <script> tag to your page.\n\nSet the <title> tag first.\n')).to.deep.equal([
        { kind: 'script', line: 1, loadsFile: false },
        { kind: 'notClosed', line: 1, tag: 'script', takes: 'paragraph' },
        { kind: 'headTag', line: 3, tag: 'title' },
        { kind: 'notClosed', line: 3, tag: 'title', takes: 'paragraph' }
      ]);
    });

    // A block tag ends the paragraph a sentence is read in, and the parser then finds no end for the tag around it.
    it('says nothing of a tag that is closed around a block tag', async () => {
      const markdown =
        '<a href="/x"><div class="card">Card</div></a>\n\n<span><div>In a span</div></span>\n\n' +
        '<b><p>Bold</p></b>\n\n<a href="/y"><h3>Heading</h3></a>\n';

      expect(await notices(markdown)).to.deep.equal([]);
    });

    // Its end tag may come in a later block, with Markdown between the two.
    it('says nothing of a tag that a block of HTML leaves open and a later block closes', async () => {
      const markdown =
        '<noscript>\n\nTurn JavaScript on.\n\n</noscript>\n\n' +
        '<details>\n<summary>More</summary>\n\nFolded **text**.\n\n</details>\n\n<div class="note">\n\nA note.\n\n</div>\n';

      expect(await notices(markdown)).to.deep.equal([]);
    });

    // No block ends it, so every block after it is inside it: folded away, or part of a link.
    it('says which tag a block of HTML leaves open for the rest of the page', async () => {
      const markdown = 'Intro.\n\n<details> is a tag that folds.\n\nMore.\n\n<a name="install">\n\nThe end.\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'notClosed', line: 3, tag: 'details', takes: 'page' },
        { kind: 'notClosed', line: 7, tag: 'a', takes: 'page' }
      ]);
    });

    // The tag around it ends it. A title holds no HTML, so it holds no block either.
    it('says which takes no more than what follows it', async () => {
      const markdown =
        '<p>GET /users/<id> returns one.</p>\n\n<table><tr><td>List<String></td></tr></table>\n\n' +
        '<title> is a tag for a name.\n\nMore.\n';

      expect(await notices(markdown)).to.deep.equal([
        { kind: 'notClosed', line: 1, tag: 'id', takes: 'following' },
        { kind: 'notClosed', line: 3, tag: 'string', takes: 'following' },
        { kind: 'headTag', line: 5, tag: 'title' },
        { kind: 'notClosed', line: 5, tag: 'title', takes: 'following' }
      ]);
    });

    // The Markdown between two blocks of HTML ends such a tag, and that is not read here.
    it('says nothing in a block of HTML of a tag that may go without its end tag', async () => {
      const markdown =
        '<ul><li>one<li>two</ul>\n\n<table><tr><td>a<td>b<tr><td>c</table>\n\n' +
        '<div><object data="/a.swf"><param name="loop" value="1"></object></div>\n\n<p align="center">\n\nCentred.\n';

      expect(await notices(markdown)).to.deep.equal([]);
    });

    it('says nothing of an .mdx page, whose tags are JSX', async () => {
      const mdx = '<script src="/js/a.js" />\n\n<button onClick={go}>Go</button>\n';

      expect(await notices(mdx, 'page.mdx')).to.deep.equal([]);
    });

    it('finds nothing in a page whose front matter is not YAML', async () => {
      expect(await notices('---\ntitle: [unclosed\n---\n<script>go()</script>\n')).to.deep.equal([]);
    });
  });
});

describe('parseSnippet', () => {
  const snippet = (markdown: string, name = '_note.md') =>
    parseSnippet(markdown, new FileName(name), `content/${name}`);

  // The page that includes it shows the HTML, as it shows its own.
  it('takes a .md snippet that holds HTML, and says what a page leaves out of it', async () => {
    const parsed = await snippet('Line<br>two\n\n<script>start();</script>\n\n![Key](/images/key.png)\n');

    expect(parsed.body._unsafeUnwrap().images.map(({ url }) => url)).to.deep.equal(['/images/key.png']);
    expect(parsed.htmlNotices).to.deep.equal([{ kind: 'script', line: 3, loadsFile: false }]);
  });

  // The build stops over it and names the page that includes the snippet, at the snippet's line.
  it('refuses an .mdx snippet with a tag whose style is not CSS, by its line', async () => {
    const mdx = '---\ntitle: Note\n---\n\n<Btn style="outline" />\n\n<div style="color">Text</div>\n';

    expect((await snippet(mdx, '_note.mdx')).body._unsafeUnwrapErr()).to.equal(
      'content/_note.mdx: the style "color" on line 7 is not valid CSS.'
    );
  });

  it('takes an .mdx snippet whose styles are CSS, or a component reads its own', async () => {
    const parsed = await snippet('<Btn style="outline" />\n\n<div style="color: red">Text</div>\n', '_note.mdx');

    expect(parsed.body.isOk()).to.be.true;
  });

  it('says nothing of the HTML of one that is not valid MDX', async () => {
    const parsed = await snippet('Text {oops\n', '_note.mdx');

    expect(parsed.body.isErr()).to.be.true;
    expect(parsed.htmlNotices).to.deep.equal([]);
  });
});
