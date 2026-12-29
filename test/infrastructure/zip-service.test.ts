import { Buffer } from 'node:buffer';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import AdmZip from 'adm-zip';
import { expect } from 'chai';
import sinon from 'sinon';
import { ZipService } from '../../src/infrastructure/zip-service.js';
import { DirectoryPath } from '../../src/types/file/directoryPath.js';
import { FileName } from '../../src/types/file/fileName.js';
import { FilePath } from '../../src/types/file/filePath.js';
import { RelativeDirectoryPath } from '../../src/types/file/relativeDirectoryPath.js';
import { RelativeFilePath } from '../../src/types/file/relativeFilePath.js';

describe('ZipService', () => {
  let root: string;
  let source: DirectoryPath;
  let archive: FilePath;

  const write = (relative: string, contents: string) => {
    const target = path.join(source.toString(), relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-service-'));
    source = new DirectoryPath(path.join(root, 'source'));
    fs.mkdirSync(source.toString());
    archive = new FilePath(new DirectoryPath(root), new FileName('archive.zip'));
  });

  afterEach(() => {
    sinon.restore();
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe('archive', () => {
    it('leaves out the excluded files and directories, named below the source as git names them', async () => {
      write('README.md', '# sdk');
      write('debug.log', 'noise');
      write(path.join('models', 'book.py'), 'class Book: ...');
      write(path.join('models', 'draft.py'), 'draft');
      write(path.join('dist', 'built.js'), 'built');
      write(path.join('dist', 'nested', 'deep.js'), 'deep');
      write(path.join('dist-notes', 'keep.md'), 'kept');
      const excluding = {
        files: ['debug.log', 'models/draft.py'].map((value) => RelativeFilePath.fromGit(value)!),
        directories: [RelativeDirectoryPath.fromGit('dist/')!]
      };

      (await new ZipService().archive(source, archive, excluding))._unsafeUnwrap();

      const names = new AdmZip(archive.toString()).getEntries().map((entry) => entry.entryName);
      expect(names).to.have.members(['README.md', 'models/book.py', 'dist-notes/keep.md']);
    });

    it('names every entry with forward slashes, whatever the platform separator', async () => {
      write('openapi.json', '{}');
      write(path.join('paths', 'pets.json'), '[]');

      expect((await new ZipService().archive(source, archive)).isOk()).to.be.true;

      const entries = new AdmZip(archive.toString()).getEntries().map((entry) => entry.entryName);
      expect(entries).to.have.members(['openapi.json', 'paths/pets.json']);
    });

    it('reports a source directory that is not there', async () => {
      const archived = await new ZipService().archive(source.join('missing'), archive);

      expect(archived._unsafeUnwrapErr()).to.contain('ENOENT');
      expect(fs.existsSync(archive.toString())).to.be.false;
    });

    it('reports a file it cannot read, and leaves no partial archive behind', async () => {
      write('openapi.json', '{}');
      fs.symlinkSync(path.join(root, 'missing'), path.join(source.toString(), 'dangling'), 'junction');

      const archived = await new ZipService().archive(source, archive);

      expect(archived._unsafeUnwrapErr()).to.contain('ENOENT');
      expect(fs.existsSync(archive.toString())).to.be.false;
    });

    it('reports a directory it cannot list, with nothing it had already listed failing after', async () => {
      fs.symlinkSync(path.join(root, 'missing'), path.join(source.toString(), 'a-dangling'), 'junction');
      fs.mkdirSync(path.join(source.toString(), 'b-unlistable'));
      const list = fs.readdirSync;
      const listInOrder = (directory: fs.PathLike) => {
        if (String(directory).endsWith('b-unlistable')) {
          throw new Error('EACCES: permission denied, scandir');
        }
        return list(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      };
      sinon.stub(fs, 'readdirSync').callsFake(listInOrder as unknown as typeof fs.readdirSync);

      const archived = await new ZipService().archive(source, archive);
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(archived._unsafeUnwrapErr()).to.contain('EACCES');
      expect(fs.existsSync(archive.toString())).to.be.false;
    });
  });

  describe('holdsEntry', () => {
    it('is true for an entry the archive holds, and false for one it does not', async () => {
      write('.mcp.json', '{}');
      (await new ZipService().archive(source, archive))._unsafeUnwrap();

      expect(await new ZipService().holdsEntry(archive, '.mcp.json')).to.be.true;
      expect(await new ZipService().holdsEntry(archive, 'README.md')).to.be.false;
    });

    it('is false, rather than throwing, for a file that is not an archive', async () => {
      fs.writeFileSync(archive.toString(), 'not a zip');

      expect(await new ZipService().holdsEntry(archive, '.mcp.json')).to.be.false;
    });
  });

  describe('unArchive', () => {
    it('expands what archive packed', async () => {
      write('openapi.json', '{}');
      write(path.join('paths', 'pets.json'), '[]');
      (await new ZipService().archive(source, archive))._unsafeUnwrap();
      const destination = new DirectoryPath(path.join(root, 'destination'));

      expect((await new ZipService().unArchive(archive, destination)).isOk()).to.be.true;

      expect(fs.readFileSync(path.join(destination.toString(), 'openapi.json'), 'utf-8')).to.equal('{}');
      expect(fs.readFileSync(path.join(destination.toString(), 'paths', 'pets.json'), 'utf-8')).to.equal('[]');
    });

    it('reports a file that is not an archive', async () => {
      fs.writeFileSync(archive.toString(), 'not a zip');

      const unpacked = await new ZipService().unArchive(archive, new DirectoryPath(path.join(root, 'destination')));

      expect(unpacked._unsafeUnwrapErr()).to.not.be.empty;
    });

    it('refuses a deflated entry that declares no size but inflates to data', async () => {
      const data = zlib.deflateRawSync(Buffer.alloc(100_000, 'a'));
      fs.writeFileSync(
        archive.toString(),
        craftZip({ method: DEFLATED, data, crc: zlib.crc32(''), names: ['bomb.txt'] })
      );
      const destination = path.join(root, 'destination');
      fs.mkdirSync(destination);

      const unpacked = await new ZipService().unArchive(archive, new DirectoryPath(destination));

      expect(unpacked.isErr()).to.be.true;
      expect(fs.readdirSync(destination)).to.be.empty;
    });

    it('refuses stored entries that declare no size but share data past the size limit', async () => {
      const data = Buffer.alloc(223_000, 'a');
      const names = Array.from({ length: 4_500 }, (_, index) => `copy-${index}.txt`);
      fs.writeFileSync(archive.toString(), craftZip({ method: STORED, data, crc: zlib.crc32(data), names }));
      const destination = path.join(root, 'destination');
      fs.mkdirSync(destination);

      const unpacked = await new ZipService().unArchive(archive, new DirectoryPath(destination));

      expect(unpacked.isErr()).to.be.true;
      expect(fs.readdirSync(destination)).to.be.empty;
    });

    it('refuses an archive that names an entry twice, rather than keeping one of the copies', async () => {
      write('a.json', '1');
      write('b.json', '2');
      (await new ZipService().archive(source, archive))._unsafeUnwrap();
      // The names are the same length, so renaming one to the other in place keeps every offset right.
      const bytes = fs.readFileSync(archive.toString()).toString('latin1').replaceAll('b.json', 'a.json');
      fs.writeFileSync(archive.toString(), Buffer.from(bytes, 'latin1'));
      const destination = path.join(root, 'destination');
      fs.mkdirSync(destination);

      const unpacked = await new ZipService().unArchive(archive, new DirectoryPath(destination));

      expect(unpacked._unsafeUnwrapErr()).to.contain('a.json');
      expect(fs.readdirSync(destination)).to.be.empty;
    });
  });
});

const STORED = 0;
const DEFLATED = 8;

/** A zip whose entries, one per name, all declare a size of 0 and point at the one local entry holding `data`. */
function craftZip({ method, data, crc, names }: { method: number; data: Buffer; crc: number; names: string[] }) {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt16LE(Buffer.byteLength(names[0]), 26);
  const head = Buffer.concat([local, Buffer.from(names[0]), data]);
  const central = Buffer.concat(
    names.map((name) => {
      const entry = Buffer.alloc(46);
      entry.writeUInt32LE(0x02014b50, 0);
      entry.writeUInt16LE(20, 4);
      entry.writeUInt16LE(20, 6);
      entry.writeUInt16LE(method, 10);
      entry.writeUInt32LE(crc, 16);
      entry.writeUInt32LE(data.length, 20);
      entry.writeUInt16LE(Buffer.byteLength(name), 28);
      return Buffer.concat([entry, Buffer.from(name)]);
    })
  );
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(head.length, 16);
  return Buffer.concat([head, central, end]);
}
