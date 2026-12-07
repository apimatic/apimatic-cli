import { expect } from 'chai';
import sinon from 'sinon';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { FileName } from '../../../src/types/file/fileName';
import { FilePath } from '../../../src/types/file/filePath';
import { WatchedHtmlFiles } from '../../../src/types/portal/watched-html-files';

describe('WatchedHtmlFiles', () => {
  const components = new DirectoryPath('src').join('components');
  const [header, footer, other] = ['header.html', 'footer.html', 'other.html'].map(
    (name) => new FilePath(components, new FileName(name))
  );
  let closes: Map<string, sinon.SinonStub>;
  let open: sinon.SinonStub;
  let watched: WatchedHtmlFiles;

  beforeEach(() => {
    closes = new Map();
    open = sinon.stub().callsFake((file: FilePath) => {
      const close = sinon.stub().resolves();
      closes.set(file.name().toString(), close);
      return { close };
    });
    watched = new WatchedHtmlFiles(open);
  });

  const opened = () => open.getCalls().map(({ args: [file] }) => (file as FilePath).name().toString());

  it('keeps the watch of a file still named, closes the one of a file no longer named, and opens one for a new file', () => {
    watched.follow([header, footer]);
    watched.follow([other, footer]);

    expect(opened()).to.deep.equal(['header.html', 'footer.html', 'other.html']);
    expect(closes.get('header.html')?.calledOnce).to.be.true;
    expect(closes.get('footer.html')?.called).to.be.false;
  });

  it('closes every watch it holds when it closes', async () => {
    watched.follow([header, footer]);

    await watched.close();

    expect([...closes.values()].every((close) => close.calledOnce)).to.be.true;
  });

  // A watch that could not start has said why; the next save of apimatic.json tries again.
  it('holds no watch for a file whose watch could not start', async () => {
    open.returns(undefined);
    watched.follow([header]);
    open.callsFake(() => ({ close: sinon.stub().resolves() }));
    watched.follow([header]);

    expect(open.calledTwice).to.be.true;
  });
});
