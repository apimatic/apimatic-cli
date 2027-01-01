import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import { DirectoryPath } from '../../src/types/file/directoryPath.js';
import { FileName } from '../../src/types/file/fileName.js';
import { FilePath } from '../../src/types/file/filePath.js';
import { TempContext } from '../../src/types/temp-context.js';

describe('TempContext', () => {
  let root: string;

  const inRoot = (...segments: string[]) => path.join(root, ...segments);

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'temp-context-'));
    fs.mkdirSync(inRoot('temp'));
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  describe('unzip', () => {
    it('reports a download that is not an archive', async () => {
      const download = new FilePath(new DirectoryPath(root), new FileName('sdk.zip'));
      fs.writeFileSync(download.toString(), 'not a zip');

      const unzipped = await new TempContext(new DirectoryPath(inRoot('temp'))).unzip(download);

      const problem = unzipped._unsafeUnwrapErr();
      expect(problem.kind).to.equal('unzipFailed');
      expect(problem.reason).to.not.be.empty;
    });
  });

  describe('saveBytes', () => {
    it('keeps an answer in a file of its own below the temp directory', async () => {
      const temp = new TempContext(new DirectoryPath(inRoot('temp')));

      const first = await temp.saveBytes(new Uint8Array([80, 75, 3, 4]));
      const second = await temp.saveBytes(new Uint8Array([80, 75, 5, 6]));

      expect(path.dirname(first.toString())).to.equal(inRoot('temp'));
      expect([...fs.readFileSync(first.toString())]).to.deep.equal([80, 75, 3, 4]);
      expect([...fs.readFileSync(second.toString())]).to.deep.equal([80, 75, 5, 6]);
    });
  });
});
