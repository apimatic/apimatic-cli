import { Buffer } from 'node:buffer';
import { expect } from 'chai';
import { err, ok, Result } from 'neverthrow';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { FilePath } from '../../../src/types/file/filePath';
import { FrameFiles } from '../../../src/types/portal/frame-files';
import { PortalConfig } from '../../../src/types/portal/portal-config';

describe('FrameFiles', () => {
  const source = new DirectoryPath('project').join('src');
  const staticDirectory = source.join('static');
  const inStatic = (relative: string) => FilePath.resolve(staticDirectory, relative);

  /** The files a block names, read as `contents` gives each: text, bytes, or why it could not be read. */
  const read = (brand: object, contents: Record<string, string | Uint8Array | Error>): FrameFiles => {
    const config = PortalConfig.fromBlock({ site: { name: 'Acme', url: 'https://example.com/docs' }, brand }, null);
    const files = config
      ._unsafeUnwrap()
      .brandSettings()
      .htmlFiles()
      .map(({ file: named, settings }) => {
        const file = named.resolveIn(source);
        const given = contents[file.relativeTo(source)];
        const bytes: Result<Uint8Array, string> =
          given instanceof Error ? err(given.message) : ok(typeof given === 'string' ? Buffer.from(given) : given);
        return { named, settings, file, contents: bytes };
      });
    return FrameFiles.read(config._unsafeUnwrap(), files, staticDirectory);
  };
  const BOTH = { header: 'components/header.html', footer: 'components/footer.html' };
  const problemsOf = (files: FrameFiles, onDisk: (FilePath | null)[] = []) =>
    files
      .shown(onDisk)
      ._unsafeUnwrapErr()
      .map(({ kind, settings }) => [kind, settings.join(', ')]);

  it('shows each file where its setting puts it, and one file both settings name as both', () => {
    const two = read(BOTH, { 'components/header.html': '<nav>Acme</nav>', 'components/footer.html': '<p>(c)</p>' });
    const one = read(
      { header: 'components/part.html', footer: 'components/part.html' },
      {
        'components/part.html': '<p>Acme</p>'
      }
    );

    expect(two.shown([])._unsafeUnwrap().html).to.deep.equal({ header: '<nav>Acme</nav>', footer: '<p>(c)</p>' });
    expect(one.shown([])._unsafeUnwrap().html).to.deep.equal({ header: '<p>Acme</p>', footer: '<p>Acme</p>' });
  });

  it('asks for each file they load from static/, a sprite without its fragment', () => {
    const files = read(BOTH, {
      'components/header.html':
        '<img src="/images/logo.png" alt="Acme"><svg><use href="/icons/sprite.svg#menu"/></svg>',
      'components/footer.html': '<a href="/terms">Terms</a><img src="https://cdn.example.com/x.png" alt="x">'
    });

    expect(files.loadedFiles().map((file) => file.relativeTo(source))).to.deep.equal([
      'static/images/logo.png',
      'static/icons/sprite.svg'
    ]);
  });

  it('refuses a file static/ holds in another case or not at all, and none it holds as spelt', () => {
    const files = read(
      { header: BOTH.header },
      { 'components/header.html': '<img src="/a.png" alt="a">\n<img src="/B.png" alt="b">\n<img src="/c.png" alt="c">' }
    );

    const problems = files.shown([inStatic('a.png'), inStatic('b.png'), null])._unsafeUnwrapErr();

    expect(problems).to.deep.equal([
      {
        kind: 'missingFile',
        file: FilePath.resolve(source, 'components/header.html'),
        settings: ['portal.brand.header'],
        line: 2,
        address: '/B.png',
        missing: { file: inStatic('B.png'), foundAs: inStatic('b.png') }
      },
      {
        kind: 'missingFile',
        file: FilePath.resolve(source, 'components/header.html'),
        settings: ['portal.brand.header'],
        line: 3,
        address: '/c.png',
        missing: { file: inStatic('c.png'), foundAs: null }
      }
    ]);
  });

  // Looked up as written, `/static/logo.png` is `static/static/logo.png`, which is not there.
  it('tells the address to write for a missing file whose address names the static folder', () => {
    const files = read(
      { header: BOTH.header },
      { 'components/header.html': '<img src="/static/logo.png" alt="Acme">' }
    );

    expect(files.shown([null])._unsafeUnwrapErr()).to.deep.equal([
      {
        kind: 'staticFolderAddress',
        file: FilePath.resolve(source, 'components/header.html'),
        settings: ['portal.brand.header'],
        line: 1,
        address: '/static/logo.png',
        served: '/logo.png'
      }
    ]);
  });

  // Notepad's "Unicode" and Windows PowerShell 5's `>` write UTF-16, which every page would show garbled.
  it('refuses bytes that are not UTF-8, and UTF-16 with its mark or without', () => {
    const utf16 = Buffer.from('<nav>Acme</nav>', 'utf16le');
    const latin1 = Buffer.from([0x3c, 0x70, 0x3e, 0x43, 0x61, 0x66, 0xe9, 0x3c, 0x2f, 0x70, 0x3e]);

    for (const bytes of [Buffer.concat([Buffer.from([0xff, 0xfe]), utf16]), utf16, latin1]) {
      expect(problemsOf(read({ header: BOTH.header }, { 'components/header.html': bytes }))).to.deep.equal([
        ['notUtf8', 'portal.brand.header']
      ]);
    }
  });

  // Pasted text can hold the character that stands for bytes some program could not read.
  it('shows UTF-8 text that holds a replacement character, and reads past a byte-order mark', () => {
    const replacement = String.fromCharCode(0xfffd);
    const mark = String.fromCharCode(0xfeff);
    const files = read(BOTH, {
      'components/header.html': `<nav>Acme ${replacement}</nav>`,
      'components/footer.html': `${mark}<p>(c)</p>`
    });

    expect(files.shown([])._unsafeUnwrap().html).to.deep.equal({
      header: `<nav>Acme ${replacement}</nav>`,
      footer: '<p>(c)</p>'
    });
  });

  it('refuses a file that is empty or could not be read, and with it the other, which is fine on its own', () => {
    const files = read(BOTH, {
      'components/header.html': ' \n',
      'components/footer.html': new Error('EBUSY: resource busy or locked')
    });
    const withOneFine = read(BOTH, { 'components/header.html': '<nav>Acme</nav>', 'components/footer.html': '' });

    expect(problemsOf(files)).to.deep.equal([
      ['empty', 'portal.brand.header'],
      ['unreadable', 'portal.brand.footer']
    ]);
    expect(problemsOf(withOneFine)).to.deep.equal([['empty', 'portal.brand.footer']]);
  });

  it('gives a font both files declare once, and each notice with its file, header first', () => {
    const acme = '@font-face { font-family: Acme; src: url(https://cdn.example.com/acme.woff2); }';
    const files = read(BOTH, {
      'components/header.html': `<style>${acme}</style><nav>Acme</nav>`,
      'components/footer.html': `<link rel="stylesheet" href="/site.css"><style>${acme}</style><p>(c)</p>`
    });

    const frame = files.shown([])._unsafeUnwrap();

    expect(frame.fontFaces).to.deep.equal([acme]);
    expect(frame.notices.map(({ kind, file }) => [kind, file.relativeTo(source)])).to.deep.equal([
      ['linkDropped', 'components/footer.html']
    ]);
  });
});
