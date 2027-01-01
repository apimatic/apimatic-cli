import { expect } from 'chai';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { FileName } from '../../../src/types/file/fileName';
import { FilePath } from '../../../src/types/file/filePath';
import { ContentNotices } from '../../../src/types/portal/content-notices';
import { GeneratedSection, PLUGIN_SECTION, SDK_SECTION } from '../../../src/types/portal/generated-pages';
import { TabEntry } from '../../../src/types/portal/portal-navigation';
import { PortalTab, SharedTabName } from '../../../src/types/portal/portal-tabs';
import { PreviewContent } from '../../../src/types/portal/preview-content';

describe('PreviewContent', () => {
  const content = new DirectoryPath('src', 'content');
  const page = (name: string) => new FilePath(content.join('api').join('api'), new FileName(name));
  const folder = (name: string) => content.join(name);

  const NONE: ContentNotices = {
    hiddenPages: [],
    unpublishedPages: [],
    unreadIncludes: [],
    ignoredNavigationFiles: [],
    sharedTabNames: [],
    noTabsListed: undefined,
    unseenHomeTitle: undefined,
    pageHtml: []
  };
  const notices = (overrides: Partial<ContentNotices>): ContentNotices => ({ ...NONE, ...overrides });

  const home: PortalTab = { owner: { kind: 'home' }, name: 'Guides', namedBy: null };
  const guides: PortalTab = {
    owner: { kind: 'folder', directory: folder('guides') },
    name: 'Guides',
    namedBy: new FilePath(folder('guides'), new FileName('nav.json'))
  };
  const shared = (name: string, tabs: PortalTab[]): SharedTabName => ({ name, tabs });

  /** The notices a save gives, when the content last shown gave `previous`. */
  const noticesAfter = (current: ContentNotices, previous: ContentNotices) =>
    new PreviewContent(previous).show(current).notices;

  it('gives every notice the first time', () => {
    const current = notices({
      hiddenPages: [page('notes.md')],
      unpublishedPages: [page('_draft.md')],
      sharedTabNames: [shared('Guides', [home, guides])]
    });

    expect(noticesAfter(current, NONE)).to.deep.equal(current);
  });

  it('gives nothing that was given before, whichever file now names a tab', () => {
    const current = notices({
      hiddenPages: [page('notes.md')],
      unpublishedPages: [page('_draft.md')],
      ignoredNavigationFiles: [new FilePath(content, new FileName('Nav.json'))],
      sharedTabNames: [shared('Guides', [home, guides])]
    });
    const again = notices({
      hiddenPages: [page('notes.md')],
      unpublishedPages: [page('_draft.md')],
      ignoredNavigationFiles: [new FilePath(content, new FileName('Nav.json'))],
      sharedTabNames: [shared('Guides', [{ ...guides, namedBy: null }, home])]
    });

    expect(noticesAfter(again, current)).to.deep.equal(NONE);
  });

  it('gives an <include> in a .md page once, however its line moves', () => {
    const at = (line: number) => notices({ unreadIncludes: [{ file: page('index.md'), line }] });

    expect(noticesAfter(at(5), NONE)).to.deep.equal(at(5));
    expect(noticesAfter(at(9), at(5))).to.deep.equal(NONE);
  });

  // The whole list, so the notice still says all that is true of the content.
  it('gives a kind of notice in full when it holds something new, and leaves the others out', () => {
    const before = notices({ hiddenPages: [page('notes.md')], sharedTabNames: [shared('Guides', [home, guides])] });
    const after = notices({
      hiddenPages: [page('notes.md'), page('faq.md')],
      sharedTabNames: [shared('Guides', [home, guides])]
    });

    expect(noticesAfter(after, before)).to.deep.equal(notices({ hiddenPages: [page('notes.md'), page('faq.md')] }));
  });

  it('gives nothing for a notice that went away, or for the same pages in another order', () => {
    const before = notices({
      hiddenPages: [page('notes.md'), page('faq.md')],
      sharedTabNames: [shared('Guides', [home, guides])]
    });
    const after = notices({ hiddenPages: [page('faq.md'), page('notes.md')] });

    expect(noticesAfter(after, before)).to.deep.equal(NONE);
  });

  // The notice is given once; adding the plugin block changes what nothing places, and so what it says.
  it('gives the missing tabs once, and again when the nodes nothing places change', () => {
    const rootNavigation = new FilePath(content, new FileName('nav.json'));
    const unplaced = (sections: GeneratedSection[]) =>
      notices({
        noTabsListed: {
          file: rootNavigation,
          unplaced: [...sections.map((section): TabEntry => ({ kind: 'generated', section })), { kind: 'apiReference' }]
        }
      });
    const before = unplaced([SDK_SECTION]);
    const same = unplaced([SDK_SECTION]);
    const withPlugin = unplaced([SDK_SECTION, PLUGIN_SECTION]);

    expect(noticesAfter(before, NONE).noTabsListed).to.deep.equal(before.noTabsListed);
    expect(noticesAfter(same, before).noTabsListed).to.be.undefined;
    expect(noticesAfter(withPlugin, before).noTabsListed).to.deep.equal(withPlugin.noTabsListed);
    expect(noticesAfter(NONE, before).noTabsListed).to.be.undefined;
  });

  it('gives the unseen Home title once', () => {
    const titled = notices({ unseenHomeTitle: new FilePath(content, new FileName('nav.json')) });

    expect(noticesAfter(titled, NONE).unseenHomeTitle).to.deep.equal(titled.unseenHomeTitle);
    expect(noticesAfter(titled, titled).unseenHomeTitle).to.be.undefined;
  });

  // A save that leaves the page's HTML as it was says nothing; one that adds a tag lists them all, as the page now is.
  it("gives a page's HTML once, and all of it again when a save adds to it", () => {
    const guide = new FilePath(folder('guides'), new FileName('intro.md'));
    const script = { kind: 'script', line: 7, loadsFile: false, file: guide } as const;
    const handler = { kind: 'eventAttribute', line: 9, attribute: 'onclick', file: guide } as const;
    const before = notices({ pageHtml: [script] });
    const after = notices({ pageHtml: [script, handler] });

    expect(noticesAfter(before, NONE).pageHtml).to.deep.equal([script]);
    expect(noticesAfter(notices({ pageHtml: [{ ...script }] }), before).pageHtml).to.deep.equal([]);
    expect(noticesAfter(after, before).pageHtml).to.deep.equal([script, handler]);
    expect(noticesAfter(notices({ pageHtml: [{ ...script, loadsFile: true }] }), before).pageHtml).to.have.length(1);
    expect(noticesAfter(NONE, after).pageHtml).to.deep.equal([]);
  });

  // Each notice's line moves with every line written above it.
  it('gives no page HTML again for a save that only moved its lines', () => {
    const guide = new FilePath(folder('guides'), new FileName('intro.md'));
    const script = { kind: 'script', line: 7, loadsFile: false, file: guide } as const;
    const handler = { kind: 'eventAttribute', line: 9, attribute: 'onclick', file: guide } as const;
    const before = notices({ pageHtml: [script, handler] });
    const moved = notices({
      pageHtml: [
        { ...script, line: 8 },
        { ...handler, line: 10 }
      ]
    });

    expect(noticesAfter(moved, before).pageHtml).to.deep.equal([]);
  });

  // Its line is not compared, so a second one is told from the first by their number.
  it('gives the page HTML again for a save that adds a second notice of the same words', () => {
    const guide = new FilePath(folder('guides'), new FileName('intro.md'));
    const placeholder = { kind: 'notClosed', line: 5, tag: 'id', takes: 'paragraph', file: guide } as const;
    const before = notices({ pageHtml: [placeholder] });
    const after = notices({ pageHtml: [placeholder, { ...placeholder, line: 9 }] });

    expect(noticesAfter(after, before).pageHtml).to.deep.equal(after.pageHtml);
    expect(noticesAfter(before, after).pageHtml).to.deep.equal([]);
  });

  it('gives a name shared by another tab than before', () => {
    const sdks: PortalTab = { owner: { kind: 'generated', section: SDK_SECTION }, name: 'Guides', namedBy: null };
    const plugin: PortalTab = { owner: { kind: 'generated', section: PLUGIN_SECTION }, name: 'Guides', namedBy: null };
    const before = notices({ sharedTabNames: [shared('Guides', [home, sdks])] });
    const after = notices({ sharedTabNames: [shared('Guides', [home, plugin])] });

    expect(noticesAfter(after, before).sharedTabNames).to.deep.equal(after.sharedTabNames);
  });
});
