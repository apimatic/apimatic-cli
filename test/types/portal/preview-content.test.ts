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
    failingNames: [],
    failingImages: []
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

  it('gives a name that a newer Node.js fails on once', () => {
    const named = (name: string) =>
      notices({ failingNames: [{ path: page(name), characters: ['^'], isShown: true, failsIn: 'newerNode' }] });

    expect(noticesAfter(named('a^b.md'), NONE)).to.deep.equal(named('a^b.md'));
    expect(noticesAfter(named('a^b.md'), named('a^b.md'))).to.deep.equal(NONE);
    expect(noticesAfter(named('c^d.md'), named('a^b.md'))).to.deep.equal(named('c^d.md'));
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

  it('gives a name shared by another tab than before', () => {
    const sdks: PortalTab = { owner: { kind: 'generated', section: SDK_SECTION }, name: 'Guides', namedBy: null };
    const plugin: PortalTab = { owner: { kind: 'generated', section: PLUGIN_SECTION }, name: 'Guides', namedBy: null };
    const before = notices({ sharedTabNames: [shared('Guides', [home, sdks])] });
    const after = notices({ sharedTabNames: [shared('Guides', [home, plugin])] });

    expect(noticesAfter(after, before).sharedTabNames).to.deep.equal(after.sharedTabNames);
  });
});
