import { expect } from 'chai';
import { Directory, DirectoryItem } from '../../../src/types/file/directory';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { FileName } from '../../../src/types/file/fileName';
import { FilePath } from '../../../src/types/file/filePath';
import { ContentFile, ContentTree, ReadPage } from '../../../src/types/portal/content-tree';
import { GeneratedPages } from '../../../src/types/portal/generated-pages';
import { parsePage, parseSnippet } from '../../../src/types/portal/page';
import { PortalLanguages } from '../../../src/types/portal/portal-languages';

// The tree is built in memory and every file handed over, so nothing here touches the disk.
describe('ContentTree', () => {
  const source = new DirectoryPath('project', 'src');
  const content = source.join('content');
  const GENERATED = GeneratedPages.of(PortalLanguages.fromBlock({ typescript: {} }, [])._unsafeUnwrap(), null);

  const file = (name: string): DirectoryItem => ({ fileName: new FileName(name) });
  const folder = (path: DirectoryPath, items: DirectoryItem[]) => new Directory(path, items);
  const relative = (files: FilePath[]) => files.map((each) => each.relativeTo(source));

  const TREE = folder(content, [
    file('index.md'),
    file('nav.json'),
    file('Nav.json'),
    file('._index.md'),
    folder(content.join('guides'), [file('intro.mdx'), file('nav.json')]),
    folder(content.join('.drafts'), [file('notes.md'), file('nav.json')]),
    folder(content.join('node_modules'), [file('README.md')])
  ]);

  const tree = new ContentTree(TREE, source);

  /** A file below `content/`, by its folders and then its name. */
  const inContent = (...path: string[]) =>
    new FilePath(content.join(...path.slice(0, -1)), new FileName(path[path.length - 1]));
  const handed = (...files: [FilePath, string][]): ContentFile[] =>
    files.map(([file, contents]) => ({ file, contents }));
  /** Pages as the source context hands them: read, and parsed as the build parses them. */
  const parsed = (...files: [FilePath, string][]): Promise<ReadPage[]> =>
    Promise.all(
      files.map(async ([file, contents]) => ({
        file,
        contents,
        parsed: await parsePage(contents, file.name(), file.relativeTo(source))
      }))
    );
  let pages: ReadPage[];

  before(async () => {
    pages = await parsed(
      [inContent('index.md'), '---\ntitle: Home\n---\n'],
      [inContent('guides', 'intro.mdx'), '---\ntitle: Intro\n---\n']
    );
  });

  it('names the pages and nav.json files the build reads, and none it passes over', () => {
    expect(relative(tree.pages())).to.deep.equal(['content/index.md', 'content/guides/intro.mdx']);
    expect(relative(tree.navigationFiles())).to.deep.equal(['content/nav.json', 'content/guides/nav.json']);
  });

  it('says which files the build reads from it, and which it passes over', () => {
    expect(tree.holds(inContent('guides', 'diagram.png'))).to.equal(true);
    expect(tree.holds(inContent('.drafts', 'sketch.png'))).to.equal(false);
    expect(tree.holds(new FilePath(source.join('static'), new FileName('logo.png')))).to.equal(false);
  });

  it('keeps what a name starting with _ holds for including, whatever its depth', () => {
    const withSnippets = new ContentTree(
      folder(content, [
        file('index.md'),
        file('_draft.md'),
        folder(content.join('_snippets'), [
          file('note.mdx'),
          file('nav.json'),
          file('key.png'),
          folder(content.join('_snippets', 'deep'), [file('more.md')])
        ]),
        folder(content.join('guides'), [file('_local.mdx'), file('set_up.mdx')])
      ]),
      source
    );

    expect(relative(withSnippets.pages())).to.deep.equal(['content/index.md', 'content/guides/set_up.mdx']);
    expect(relative(withSnippets.snippets())).to.have.members([
      'content/_draft.md',
      'content/_snippets/note.mdx',
      'content/_snippets/deep/more.md',
      'content/guides/_local.mdx'
    ]);
    expect(withSnippets.navigationFiles()).to.be.empty;
    expect(withSnippets.holds(inContent('_snippets', 'key.png'))).to.equal(true);
  });

  it('refuses a snippet it was told could not be read', () => {
    const note = { file: inContent('_snippets', 'note.mdx'), contents: undefined, parsed: undefined };
    const snippets = [{ ...note, isIncluded: true }];

    const checked = tree.check({ pages, snippets, navigationFiles: [], missingImages: [] }, [], GENERATED);

    expect(checked._unsafeUnwrapErr()).to.deep.include({
      kind: 'invalidSnippets',
      errors: ['content/_snippets/note.mdx could not be read.']
    });
  });

  it('counts no snippet as a page of its folder', async () => {
    const onlySnippets = new ContentTree(
      folder(content, [file('index.md'), file('nav.json'), folder(content.join('parts'), [file('_note.mdx')])]),
      source
    );
    const navigationFiles = handed([inContent('nav.json'), JSON.stringify({ tabs: [], pages: ['index', 'parts'] })]);
    const home = await parsed([inContent('index.md'), '---\ntitle: Home\n---\n']);

    const checked = onlySnippets.check(
      { pages: home, snippets: [], navigationFiles, missingImages: [] },
      [],
      GENERATED
    );

    expect(checked._unsafeUnwrapErr()).to.deep.equal([
      {
        kind: 'invalidNavigation',
        errors: [
          "content/nav.json: 'parts' is a folder with no page in it or below it, so it is not in the sidebar. " +
            'Add a page to it, or remove the entry.'
        ]
      }
    ]);
  });

  it('judges the files it is handed', () => {
    const navigationFiles = handed(
      [inContent('nav.json'), JSON.stringify({ tabs: ['guides'], pages: ['index', 'missing'] })],
      [inContent('guides', 'nav.json'), JSON.stringify({ title: 'Guides' })]
    );

    const checked = tree.check({ pages, snippets: [], navigationFiles, missingImages: [] }, [], GENERATED);

    expect(checked._unsafeUnwrapErr()).to.deep.equal([
      {
        kind: 'invalidNavigation',
        errors: ["content/nav.json: 'missing' is not a page or folder in this directory."]
      }
    ]);
  });

  // Looked up by the caller, which has the disk; refused here, with the page problems ahead of the navigation's.
  it('refuses the images it is told the build would not find', () => {
    const navigationFiles = handed([
      inContent('nav.json'),
      JSON.stringify({ tabs: ['guides'], pages: ['index', 'missing'] })
    ]);
    const image = {
      file: inContent('index.md'),
      line: 3,
      address: '/images/logo.png',
      missing: new FilePath(source.join('static', 'images'), new FileName('logo.png'))
    };

    const problems = tree
      .check({ pages, snippets: [], navigationFiles, missingImages: [image] }, [], GENERATED)
      ._unsafeUnwrapErr();

    expect(problems.map(({ kind }) => kind)).to.deep.equal(['missingImages', 'invalidNavigation']);
    expect(problems[0]).to.deep.equal({ kind: 'missingImages', images: [image] });
  });

  it('names the tabs from what it is handed', () => {
    const navigationFiles = handed(
      [inContent('nav.json'), JSON.stringify({ title: 'Guides', tabs: ['guides'], pages: ['index'] })],
      [inContent('guides', 'nav.json'), JSON.stringify({ title: 'Guides' })]
    );

    const notices = tree
      .check({ pages, snippets: [], navigationFiles, missingImages: [] }, [], GENERATED)
      ._unsafeUnwrap();

    expect(notices.sharedTabNames.map(({ name, tabs }) => [name, tabs.map(({ owner }) => owner.kind)])).to.deep.equal([
      ['Guides', ['home', 'folder']]
    ]);
    expect(relative(notices.ignoredNavigationFiles)).to.deep.equal(['content/Nav.json']);
  });

  it('says which page holds HTML the build does not show as written', async () => {
    const navigationFiles = handed(
      [inContent('nav.json'), JSON.stringify({ tabs: ['guides'], pages: ['index'] })],
      [inContent('guides', 'nav.json'), JSON.stringify({ title: 'Guides' })]
    );
    const withHtml = await parsed(
      [inContent('index.md'), '---\ntitle: Home\n---\n\n<script src="/js/a.js"></script>\n'],
      [inContent('guides', 'intro.mdx'), '---\ntitle: Intro\n---\n\n<script src="/js/a.js"></script>\n']
    );

    const notices = tree
      .check({ pages: withHtml, snippets: [], navigationFiles, missingImages: [] }, [], GENERATED)
      ._unsafeUnwrap();

    expect(notices.pageHtml).to.deep.equal([{ kind: 'script', line: 5, loadsFile: true, file: inContent('index.md') }]);
  });

  // One that no page includes is still being written, and the build never reads it.
  it('says it of a snippet too, once a page includes the whole of it', async () => {
    const navigationFiles = handed(
      [inContent('nav.json'), JSON.stringify({ tabs: ['guides'], pages: ['index'] })],
      [inContent('guides', 'nav.json'), JSON.stringify({ title: 'Guides' })]
    );
    const plain = await parsed(
      [inContent('index.md'), '---\ntitle: Home\n---\n'],
      [inContent('guides', 'intro.mdx'), '---\ntitle: Intro\n---\n']
    );
    const html = '<button onclick="start()">Start</button>\n';
    const snippet = async (name: string, isIncluded: boolean) => {
      const file = inContent('_snippets', name);
      const read = await parseSnippet(html, file.name(), file.relativeTo(source));
      return { file, contents: html, parsed: read, isIncluded };
    };
    const snippets = [await snippet('used.md', true), await snippet('draft.md', false)];

    const notices = tree
      .check({ pages: plain, snippets, navigationFiles, missingImages: [] }, [], GENERATED)
      ._unsafeUnwrap();

    expect(notices.pageHtml).to.deep.equal([
      { kind: 'eventAttribute', line: 1, attribute: 'onclick', file: inContent('_snippets', 'used.md') }
    ]);
  });

  // The shared-name warning describes the tabs, so it lists them as the tab bar shows them.
  it('names the tabs in the order the tab bar shows them, tokens interleaved with folders', () => {
    const navigationFiles = handed(
      [
        inContent('nav.json'),
        JSON.stringify({ title: 'Home', tabs: ['apimatic:sdks', 'guides', 'apimatic:api'], pages: ['index'] })
      ],
      [inContent('guides', 'nav.json'), JSON.stringify({ title: 'Guides' })]
    );

    const notices = tree
      .check({ pages, snippets: [], navigationFiles, missingImages: [] }, [], GENERATED)
      ._unsafeUnwrap();

    expect(notices.sharedTabNames).to.deep.equal([]);
  });

  it('lists a tab named like Home after it, however early its token comes', () => {
    const navigationFiles = handed(
      [inContent('nav.json'), JSON.stringify({ title: 'SDKs', tabs: ['apimatic:sdks', 'guides'], pages: ['index'] })],
      [inContent('guides', 'nav.json'), JSON.stringify({ title: 'Guides' })]
    );

    const notices = tree
      .check({ pages, snippets: [], navigationFiles, missingImages: [] }, [], GENERATED)
      ._unsafeUnwrap();

    expect(notices.sharedTabNames.map(({ name, tabs }) => [name, tabs.map(({ owner }) => owner.kind)])).to.deep.equal([
      ['SDKs', ['home', 'generated']]
    ]);
  });

  // A section `tabs` does not name is a folder in Home's sidebar, so its name clashes with no tab's.
  it('leaves a section tabs does not name out of the tabs, and out of the shared names', () => {
    const sharedWith = (root: Record<string, unknown>) =>
      tree
        .check(
          {
            pages,
            snippets: [],
            navigationFiles: handed(
              [inContent('nav.json'), JSON.stringify(root)],
              [inContent('guides', 'nav.json'), JSON.stringify({ title: 'Guides' })]
            ),
            missingImages: []
          },
          [],
          GENERATED
        )
        ._unsafeUnwrap()
        .sharedTabNames.map(({ name, tabs }) => [name, tabs.map(({ owner }) => owner.kind)]);

    expect(sharedWith({ title: 'SDKs', tabs: ['apimatic:sdks'], pages: ['index'] })).to.deep.equal([
      ['SDKs', ['home', 'generated']]
    ]);
    expect(sharedWith({ title: 'SDKs', tabs: [], pages: ['index', 'apimatic:sdks'] })).to.deep.equal([]);
    expect(sharedWith({ title: 'API Reference', tabs: [], pages: ['index', 'api'] })).to.deep.equal([]);
    expect(sharedWith({ title: 'API Reference', tabs: [], pages: ['index', 'apimatic:api'] })).to.deep.equal([]);
    expect(sharedWith({ title: 'API Reference', tabs: [], pages: ['index'] })).to.deep.equal([]);
    expect(sharedWith({ title: 'API Reference', tabs: ['api'], pages: ['index'] })).to.deep.equal([
      ['API Reference', ['home', 'apiReference']]
    ]);
  });
});
