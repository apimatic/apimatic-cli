import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import sinon from 'sinon';
import { envInfo } from '../../../src/infrastructure/env-info.js';
import {
  STUB_SCHEMA_FILE_NAME,
  StubDirectoryService
} from '../../../src/infrastructure/mock/stub-directory-service.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { sampleFiles } from '../../helpers/mock-sample.js';
import { successStub } from '../../helpers/mock-stubs.js';

describe('StubDirectoryService', () => {
  let root: string;

  const write = (name: string, content: string) => fs.writeFileSync(path.join(root, name), content);
  const load = (directory = root) => new StubDirectoryService().load(new DirectoryPath(directory));

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'apimatic-mock-stubs-'));
  });

  afterEach(() => {
    sinon.restore();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('loads the 20 stubs of the sample set from its directory', async () => {
    Object.entries(sampleFiles).forEach(([name, content]) => write(name, content));

    const loaded = await load();

    expect(loaded._unsafeUnwrap().all).to.have.lengthOf(20);
  });

  it('loads no stubs from an empty directory', async () => {
    const loaded = await load();

    expect(loaded._unsafeUnwrap().all).to.deep.equal([]);
  });

  it('names each stub by its file, in ordinal name order', async () => {
    write('a.json', successStub({ name: 'second' }));
    write('B.json', successStub({ name: 'first' }));

    const loaded = await load();

    expect(loaded._unsafeUnwrap().all.map((stub) => [stub.file, stub.name])).to.deep.equal([
      ['B.json', 'first'],
      ['a.json', 'second']
    ]);
  });

  it('skips a dot file and loads a file whose extension is in upper case', async () => {
    write('._01-op.json', '\u0000\u0005\u0016\u0007');
    write('02-op.JSON', successStub());

    const loaded = await load();

    expect(loaded._unsafeUnwrap().all.map((stub) => stub.file)).to.deep.equal(['02-op.JSON']);
  });

  it('reads the top level alone: not a file in a subfolder, nor a folder named like a stub file', async () => {
    write('a.json', successStub());
    fs.mkdirSync(path.join(root, 'sub'));
    write(path.join('sub', 'e.json'), 'not json');
    fs.mkdirSync(path.join(root, 'folder.json'));

    const loaded = await load();

    expect(loaded._unsafeUnwrap().all.map((stub) => stub.file)).to.deep.equal(['a.json']);
  });

  it('skips a file that is not a stub file', async () => {
    write('a.json', successStub());
    write('README.md', '# stubs');

    const loaded = await load();

    expect(loaded._unsafeUnwrap().all).to.have.lengthOf(1);
  });

  it('reports every problem of every file', async () => {
    write('a.json', successStub());
    write('b.json', successStub());
    write('c.json', '');

    const failure = (await load())._unsafeUnwrapErr();

    const problems = failure.kind === 'stubFiles' ? failure.problems : [];
    expect(problems.map((problem) => `${problem.file} ${problem.path}`.trimEnd())).to.deep.equal([
      'b.json /0/name',
      'c.json'
    ]);
  });

  it('answers that a directory that is not there is missing', async () => {
    const loaded = await load(path.join(root, 'missing'));

    expect(loaded._unsafeUnwrapErr()).to.deep.equal({ kind: 'directory', problem: { kind: 'missing' } });
  });

  it('reports a directory it may not list as a problem of the directory', async function () {
    // Windows keeps no such permission bit, and root reads any directory.
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      this.skip();
    }
    write('a.json', successStub());
    fs.chmodSync(root, 0o000);

    const failure = (await load().finally(() => fs.chmodSync(root, 0o700)))._unsafeUnwrapErr();

    const problem = failure.kind === 'directory' ? failure.problem : undefined;
    expect([problem?.kind, problem?.kind === 'unreadable' && problem.reason.length > 0]).to.deep.equal([
      'unreadable',
      true
    ]);
  });

  it('answers that it was given a file when a stub file stands in place of its directory', async () => {
    write('a.json', successStub());

    const loaded = await load(path.join(root, 'a.json'));

    expect(loaded._unsafeUnwrapErr()).to.deep.equal({ kind: 'directory', problem: { kind: 'notADirectory' } });
  });

  describe('the schema the CLI ships', () => {
    const shipping = (schema?: string) => {
      const packageRoot = path.join(root, 'package');
      fs.mkdirSync(packageRoot);
      if (schema !== undefined) {
        fs.writeFileSync(path.join(packageRoot, STUB_SCHEMA_FILE_NAME), schema);
      }
      sinon.stub(envInfo, 'packageRoot').returns(new DirectoryPath(packageRoot));
    };

    it('is a failure of its own when it is not there, whatever the directory holds', async () => {
      shipping();

      const failure = (await load())._unsafeUnwrapErr();

      expect([failure.kind, failure.kind === 'schemaUnreadable' && failure.reason.length > 0]).to.deep.equal([
        'schemaUnreadable',
        true
      ]);
    });

    it('is a failure of its own when it is no JSON', async () => {
      shipping('{');

      const failure = (await load())._unsafeUnwrapErr();

      expect(failure.kind).to.equal('schemaUnreadable');
    });

    it('is refused in the words of the schema reader when it is no schema', async () => {
      shipping('[]');

      const loaded = await load();

      expect(loaded._unsafeUnwrapErr()).to.deep.equal({
        kind: 'schemaRefused',
        message: 'The stub schema is not a JSON object.'
      });
    });
  });
});
