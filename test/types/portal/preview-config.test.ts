import { expect } from 'chai';
import sinon from 'sinon';
import { FileName } from '../../../src/types/file/fileName';
import { FilePath } from '../../../src/types/file/filePath';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { HtmlNotice, PortalSourceProblem } from '../../../src/types/portal/portal-source';
import { PreviewConfig } from '../../../src/types/portal/preview-config';

describe('PreviewConfig', () => {
  const source = new DirectoryPath('src');
  const logo = new FilePath(source.join('static'), new FileName('logo.png'));
  const shown = (staticFiles: FilePath[] = [], htmlNotices: HtmlNotice[] = []) => ({ staticFiles, htmlNotices });

  afterEach(() => {
    sinon.restore();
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
    const refused: PortalSourceProblem = { kind: 'missingConfig' };

    it('says so when the edit wrote something', () => {
      expect(new PreviewConfig(shown(), false).show(shown(), true).applied).to.equal(true);
    });

    it('stays quiet when it wrote nothing', () => {
      expect(new PreviewConfig(shown(), false).show(shown(), false).applied).to.equal(false);
    });

    it('says so after a refusal even when nothing was written, and only once', () => {
      const preview = new PreviewConfig(shown(), false);
      preview.refuse(refused);

      expect(preview.show(shown(), false).applied).to.equal(true);
      expect(preview.show(shown(), false).applied).to.equal(false);
    });

    it('takes a refusal as fixed by a save that also wrote something, and not again after it', () => {
      const preview = new PreviewConfig(shown(), false);
      preview.refuse(refused);

      expect(preview.show(shown(), true).applied).to.equal(true);
      expect(preview.show(shown(), false).applied).to.equal(false);
    });
  });

  // Each file of a Save All has a watch of its own, so one save is handled once for each file it wrote.
  describe('whether to tell a refusal', () => {
    const header = new FilePath(source.join('components'), new FileName('header.html'));
    const script = (line: number): PortalSourceProblem => ({
      kind: 'invalidHtml',
      findings: [{ kind: 'script', line, file: header, settings: ['portal.brand.header'] }]
    });

    it('tells one, and not the same one again a moment later', () => {
      const clock = sinon.useFakeTimers();
      const preview = new PreviewConfig(shown(), false);

      expect(preview.refuse(script(3))).to.equal(true);
      clock.tick(200);
      expect(preview.refuse(script(3))).to.equal(false);
    });

    it('tells another one that follows at once', () => {
      const clock = sinon.useFakeTimers();
      const preview = new PreviewConfig(shown(), false);
      preview.refuse(script(3));
      clock.tick(200);

      expect(preview.refuse(script(4))).to.equal(true);
    });

    it('tells the same one again for a later save', () => {
      const clock = sinon.useFakeTimers();
      const preview = new PreviewConfig(shown(), false);
      preview.refuse(script(3));
      clock.tick(5000);

      expect(preview.refuse(script(3))).to.equal(true);
    });

    // An undo and a redo, or a format on save: the last word was that the edit was applied.
    it('tells the same one again a moment later, once a save between them was accepted', () => {
      const clock = sinon.useFakeTimers();
      const preview = new PreviewConfig(shown(), false);
      preview.refuse(script(3));
      clock.tick(300);
      preview.show(shown(), false);
      clock.tick(300);

      expect(preview.refuse(script(3))).to.equal(true);
    });
  });

  describe("the header's and footer's warnings", () => {
    const header = new FilePath(source.join('components'), new FileName('header.html'));
    const link = (line: number): HtmlNotice => ({ kind: 'linkDropped', line, file: header });

    it('gives those the startup did not, on the save that brings them, and not on the next', () => {
      const preview = new PreviewConfig(shown([], [link(1)]), false);

      expect(preview.show(shown([], [link(1), link(4)]), true).notices).to.deep.equal([link(4)]);
      expect(preview.show(shown([], [link(1), link(4)]), true).notices).to.be.empty;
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
