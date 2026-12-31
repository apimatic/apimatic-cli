import { expect } from 'chai';
import { frontmatter } from 'fumadocs-core/content/md/frontmatter';
import { pageSchema } from 'fumadocs-core/source/schema';
import { FileName } from '../../../src/types/file/fileName';
import { parsePage } from '../../../src/types/portal/page';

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

    it('names each image with a % in the path of its file, however it is written', async () => {
      const named = async (markdown: string, name?: string) =>
        (await page(markdown, name)).percentImages.map(({ address, line, failsIn }) => [line, address, failsIn]);

      expect(
        await named('![a](./50%25.png)\n\n![b](<./50%.png>)\n\n![c](/50%25/c.png)\n\n![d][e]\n\n[e]: ./100%.png\n')
      ).to.deep.equal([
        [1, './50%25.png', 'preview'],
        [3, './50%.png', 'build'],
        [5, '/50%25/c.png', 'preview'],
        [7, './100%.png', 'build']
      ]);
      expect(await named('<img src="./50%.png" />\n', 'page.mdx')).to.deep.equal([[1, './50%.png', 'preview']]);
      expect(await named('![a](./a%20b.png)\n\n![b](./a.png?width=50%25)\n')).to.deep.equal([]);
    });

    // `remarkImage` decodes every Markdown address but a `data:` one, and an `<img>` not at all.
    it('names each other address the build fails to decode, remote ones too', async () => {
      const undecodable = async (markdown: string, name?: string) =>
        (await page(markdown, name)).percentImages.map(({ address, line, isInPath }) => [line, address, isInPath]);

      expect(
        await undecodable(
          '![a](https://example.com/50%.png)\n\n![b](https://example.com/50%25.png)\n\n' +
            '![c](data:image/svg+xml,50%)\n\n![d](./a.png?width=50%)\n\n![e](https://example.com/caf%E9.png)\n'
        )
      ).to.deep.equal([
        [1, 'https://example.com/50%.png', false],
        [7, './a.png?width=50%', false],
        [9, 'https://example.com/caf%E9.png', false]
      ]);
      expect(await undecodable('<img src="https://example.com/50%.png" />\n', 'page.mdx')).to.deep.equal([]);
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

    // The build leaves out a `.md` page's HTML, an `<img>` with the rest.
    it('leaves out an <img> in a .md page', async () => {
      expect(await images('<img src="./a.png">\n\nInline <img src="./b.png"> here.\n')).to.deep.equal([]);
    });
  });
});
