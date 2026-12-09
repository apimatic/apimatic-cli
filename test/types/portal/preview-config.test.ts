import { expect } from 'chai';
import { FileName } from '../../../src/types/file/fileName';
import { FilePath } from '../../../src/types/file/filePath';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { HtmlFileNotice } from '../../../src/types/portal/portal-source';
import { PreviewConfig } from '../../../src/types/portal/preview-config';

describe('PreviewConfig', () => {
  const source = new DirectoryPath('src');
  const logo = new FilePath(source.join('static'), new FileName('logo.png'));
  const shown = (filesFromStatic: FilePath[] = [], notices: HtmlFileNotice[] = []) => ({
    filesFromStatic,
    frame: { html: { header: null, footer: null }, notices, fontFaces: [], stylesheets: [] }
  });

  describe('a static file loaded while the static directory is not served', () => {
    it('is said on the save that first loads one, and not on the next', () => {
      const preview = new PreviewConfig(shown(), false);

      expect(preview.staticDirectoryNotServed(shown([logo]))).to.equal(true);
      preview.show(shown([logo]), true);
      expect(preview.staticDirectoryNotServed(shown([logo, logo]))).to.equal(false);
    });

    it('is not said when the directory is served', () => {
      expect(new PreviewConfig(shown(), true).staticDirectoryNotServed(shown([logo]))).to.equal(false);
    });

    it('is not said for an edit that loads no static file', () => {
      expect(new PreviewConfig(shown(), false).staticDirectoryNotServed(shown())).to.equal(false);
    });
  });

  describe('whether to say an edit was applied', () => {
    it('says so when the edit wrote something', () => {
      expect(new PreviewConfig(shown(), false).show(shown(), true).applied).to.equal(true);
    });

    it('stays quiet when it wrote nothing', () => {
      expect(new PreviewConfig(shown(), false).show(shown(), false).applied).to.equal(false);
    });

    it('says so after a refusal even when nothing was written, and only once', () => {
      const preview = new PreviewConfig(shown(), false);
      preview.refuse();

      expect(preview.show(shown(), false).applied).to.equal(true);
      expect(preview.show(shown(), false).applied).to.equal(false);
    });

    it('takes a refusal as fixed by a save that also wrote something, and not again after it', () => {
      const preview = new PreviewConfig(shown(), false);
      preview.refuse();

      expect(preview.show(shown(), true).applied).to.equal(true);
      expect(preview.show(shown(), false).applied).to.equal(false);
    });
  });

  describe("the header's and footer's notices", () => {
    const header = new FilePath(source.join('components'), new FileName('header.html'));
    const link = (line: number): HtmlFileNotice => ({ kind: 'linkDropped', line, file: header });

    it('gives those the startup did not, on the save that brings them, and not on the next', () => {
      const preview = new PreviewConfig(shown([], [link(1)]), false);

      expect(preview.show(shown([], [link(1), link(4)]), true).notices).to.deep.equal([link(4)]);
      expect(preview.show(shown([], [link(1), link(4)]), true).notices).to.be.empty;
    });

    it('takes two on one line for two when they are of different selectors or links', () => {
      const selector = (name: string): HtmlFileNotice => ({
        kind: 'pageSelector',
        line: 2,
        selector: name,
        file: header
      });
      const inPath = (address: string): HtmlFileNotice => ({
        kind: 'pathInLink',
        line: 3,
        address,
        path: '/docs',
        fix: address.slice('/docs'.length),
        file: header
      });
      const preview = new PreviewConfig(shown([], [selector('body'), inPath('/docs/pricing')]), false);

      expect(
        preview.show(
          shown([], [selector('body'), selector(':root'), inPath('/docs/pricing'), inPath('/docs/terms')]),
          true
        ).notices
      ).to.deep.equal([selector(':root'), inPath('/docs/terms')]);
    });

    it('gives one again once a save has taken it away and another brings it back', () => {
      const preview = new PreviewConfig(shown([], [link(1)]), false);
      preview.show(shown(), true);

      expect(preview.show(shown([], [link(1)]), true).notices).to.deep.equal([link(1)]);
    });
  });
});
