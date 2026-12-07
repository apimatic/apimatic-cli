import { expect } from 'chai';
import { FileName } from '../../../src/types/file/fileName';
import { FilePath } from '../../../src/types/file/filePath';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { PortalConfig } from '../../../src/types/portal/portal-config';
import { HtmlNotice } from '../../../src/types/portal/portal-source';
import { PreviewConfig } from '../../../src/types/portal/preview-config';

describe('PreviewConfig', () => {
  const config = (block: object) => PortalConfig.fromBlock(block, { name: 'Pets', description: null })._unsafeUnwrap();
  const named = (name: string) => config({ site: { name } });
  const withLogo = (name: string) => config({ site: { name }, brand: { logo: 'static/logo.png' } });
  const shown = (portal: PortalConfig, htmlNotices: HtmlNotice[] = []) => ({ config: portal, htmlNotices });

  describe('a static file named while the static directory is not served', () => {
    it('is said on the save that first names one, and not on the next', () => {
      const preview = new PreviewConfig(shown(named('Pets')), false);

      expect(preview.staticDirectoryNotServed(withLogo('Pets'))).to.equal(true);
      preview.show(shown(withLogo('Pets')), true);
      expect(preview.staticDirectoryNotServed(withLogo('Cats'))).to.equal(false);
    });

    it('is said for a listed script file as for a logo, and not for a script at an address', () => {
      const listing = (src: string) => config({ site: { name: 'Pets' }, scripts: [{ src, category: 'functional' }] });
      const preview = new PreviewConfig(shown(named('Pets')), false);

      expect(preview.staticDirectoryNotServed(listing('https://cdn.example.com/widget.js'))).to.equal(false);
      expect(preview.staticDirectoryNotServed(listing('static/js/widget.js'))).to.equal(true);
    });

    it('is not said when the directory is served', () => {
      expect(new PreviewConfig(shown(named('Pets')), true).staticDirectoryNotServed(withLogo('Pets'))).to.equal(false);
    });

    it('is not said for an edit that names no static file', () => {
      expect(new PreviewConfig(shown(named('Pets')), false).staticDirectoryNotServed(named('Cats'))).to.equal(false);
    });
  });

  describe('whether to say an edit was applied', () => {
    it('says so when the edit wrote something', () => {
      expect(new PreviewConfig(shown(named('Pets')), false).show(shown(named('Cats')), true).applied).to.equal(true);
    });

    it('stays quiet when it wrote nothing', () => {
      expect(new PreviewConfig(shown(named('Pets')), false).show(shown(named('Pets')), false).applied).to.equal(false);
    });

    it('says so after a refusal even when nothing was written, and only once', () => {
      const preview = new PreviewConfig(shown(named('Pets')), false);
      preview.refuse();

      expect(preview.show(shown(named('Pets')), false).applied).to.equal(true);
      expect(preview.show(shown(named('Pets')), false).applied).to.equal(false);
    });

    it('takes a refusal as fixed by a save that also wrote something, and not again after it', () => {
      const preview = new PreviewConfig(shown(named('Pets')), false);
      preview.refuse();

      expect(preview.show(shown(named('Cats')), true).applied).to.equal(true);
      expect(preview.show(shown(named('Cats')), false).applied).to.equal(false);
    });
  });

  describe("the header's and footer's warnings", () => {
    const header = new FilePath(new DirectoryPath('src').join('components'), new FileName('header.html'));
    const link = (line: number): HtmlNotice => ({ kind: 'linkDropped', line, file: header });

    it('gives those the startup did not, on the save that brings them, and not on the next', () => {
      const preview = new PreviewConfig(shown(named('Pets'), [link(1)]), false);

      expect(preview.show(shown(named('Pets'), [link(1), link(4)]), true).notices).to.deep.equal([link(4)]);
      expect(preview.show(shown(named('Pets'), [link(1), link(4)]), true).notices).to.be.empty;
    });

    it('takes two on one line for two when they are of different selectors or links', () => {
      const selector = (name: string): HtmlNotice => ({
        kind: 'pageSelector',
        line: 2,
        selector: name,
        file: header
      });
      const inPath = (address: string): HtmlNotice => ({
        kind: 'pathInLink',
        line: 3,
        address,
        path: '/docs',
        fix: address.slice('/docs'.length),
        file: header
      });
      const preview = new PreviewConfig(shown(named('Pets'), [selector('body'), inPath('/docs/pricing')]), false);

      expect(
        preview.show(
          shown(named('Pets'), [selector('body'), selector(':root'), inPath('/docs/pricing'), inPath('/docs/terms')]),
          true
        ).notices
      ).to.deep.equal([selector(':root'), inPath('/docs/terms')]);
    });

    it('gives one again once a save has taken it away and another brings it back', () => {
      const preview = new PreviewConfig(shown(named('Pets'), [link(1)]), false);
      preview.show(shown(named('Pets')), true);

      expect(preview.show(shown(named('Pets'), [link(1)]), true).notices).to.deep.equal([link(1)]);
    });
  });
});
