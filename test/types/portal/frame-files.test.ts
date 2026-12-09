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

  /**
   * The files a block names and the stylesheets they link, read as `contents` gives each from `src`: text, bytes, or
   * why it could not be read. One `contents` leaves out is not there.
   */
  const read = (brand: object, contents: Record<string, string | Uint8Array | Error>): FrameFiles => {
    const config = PortalConfig.fromBlock(
      { site: { name: 'Acme', url: 'https://example.com/docs' }, brand },
      null
    )._unsafeUnwrap();
    const bytesOf = (file: FilePath): Result<Uint8Array, string> => {
      const given = contents[file.relativeTo(source)] ?? new Error('ENOENT: no such file or directory');
      return given instanceof Error ? err(given.message) : ok(typeof given === 'string' ? Buffer.from(given) : given);
    };
    const files = config
      .brandSettings()
      .htmlFiles()
      .map(({ file: named, settings }) => {
        const file = named.resolveIn(source);
        return { named, settings, file, contents: bytesOf(file) };
      });
    const stylesheets = FrameFiles.linkedStylesheets(files, staticDirectory).map((file) => ({
      file,
      contents: bytesOf(file)
    }));
    return FrameFiles.read(config, files, stylesheets, staticDirectory);
  };
  /** As shown with every file they load from `static/` there as spelt. */
  const asSpelt = (files: FrameFiles) => files.shown(files.loadedFiles());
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

  it('tells the problems of a file in the order of their lines, a missing file among them', () => {
    const files = read(
      { header: BOTH.header },
      {
        'components/header.html':
          '<nav>Acme</nav>\n<img src="/logo.png" alt="Acme">\n<a href="pricing.html">Pricing</a>'
      }
    );

    expect(
      files
        .shown([null])
        ._unsafeUnwrapErr()
        .map((problem) => [problem.kind, 'line' in problem && problem.line])
    ).to.deep.equal([
      ['missingFile', 2],
      ['relativeAddress', 3]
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
      'components/footer.html': `<link rel="stylesheet" href="https://acme.com/site.css"><style>${acme}</style><p>(c)</p>`
    });

    const frame = files.shown([])._unsafeUnwrap();

    expect(frame.fontFaces).to.deep.equal([acme]);
    expect(frame.notices.map(({ kind, file }) => [kind, file.relativeTo(source)])).to.deep.equal([
      ['linkDropped', 'components/footer.html']
    ]);
  });

  describe('the stylesheets they link from static/', () => {
    const site = 'static/css/site.css';

    it('shows the CSS of a stylesheet both files link in each, read once, and gives it for portal serve to watch', () => {
      const files = read(BOTH, {
        'components/header.html': '<link rel="stylesheet" href="/css/site.css"><nav class="bar">Acme</nav>',
        'components/footer.html': '<link rel="stylesheet" href="/css/./site.css"><p class="bar">(c)</p>',
        [site]: '.bar { color: red }'
      });

      const frame = asSpelt(files)._unsafeUnwrap();

      expect(frame.html).to.deep.equal({
        header: '<style>.bar { color: red }</style><nav class="bar">Acme</nav>',
        footer: '<style>.bar { color: red }</style><p class="bar">(c)</p>'
      });
      expect(frame.stylesheets).to.deep.equal([inStatic('css/site.css')]);
    });

    it("gives a stylesheet's notices and fonts with its own file and lines, and looks up what it loads beside it", () => {
      const files = read(BOTH, {
        'components/header.html': '<link rel="stylesheet" href="/css/site.css"><nav>Acme</nav>',
        'components/footer.html': '<link rel="stylesheet" href="/css/site.css"><p>(c)</p>',
        [site]: [
          '@font-face { font-family: Acme; src: url(../fonts/acme.woff2); }',
          ':root { --brand: red }',
          '.bar { background: url(bar.png) }'
        ].join('\n')
      });

      const frame = asSpelt(files)._unsafeUnwrap();

      expect(files.loadedFiles().map((file) => file.relativeTo(source))).to.deep.equal([
        site,
        site,
        'static/fonts/acme.woff2',
        'static/css/bar.png'
      ]);
      expect(frame.fontFaces).to.deep.equal(['@font-face { font-family: Acme; src: url(/fonts/acme.woff2); }']);
      expect(frame.notices).to.deep.equal([
        { kind: 'pageSelector', line: 2, selector: ':root', file: inStatic('css/site.css') }
      ]);
    });

    it('refuses what a stylesheet loads and static/ does not hold, and CSS it cannot read, once for both files', () => {
      const files = read(BOTH, {
        'components/header.html': '<link rel="stylesheet" href="/css/site.css"><nav>Acme</nav>',
        'components/footer.html': '<link rel="stylesheet" href="/css/site.css"><p>(c)</p>',
        [site]: '.bar { background: url(../images/bar.png) }\n.b { color: red'
      });

      expect(files.shown([inStatic('css/site.css'), inStatic('css/site.css'), null])._unsafeUnwrapErr()).to.deep.equal([
        {
          kind: 'unreadableCss',
          file: inStatic('css/site.css'),
          settings: ['portal.brand.header', 'portal.brand.footer'],
          line: 2,
          reason: 'Unclosed block'
        }
      ]);

      const missing = read(
        { header: BOTH.header },
        {
          'components/header.html': '<link rel="stylesheet" href="/css/site.css"><nav>Acme</nav>',
          [site]: '.bar { background: url(../images/bar.png) }'
        }
      );
      expect(missing.shown([inStatic('css/site.css'), null])._unsafeUnwrapErr()).to.deep.equal([
        {
          kind: 'missingFile',
          file: inStatic('css/site.css'),
          settings: ['portal.brand.header'],
          line: 1,
          address: '../images/bar.png',
          missing: { file: inStatic('images/bar.png'), foundAs: null }
        }
      ]);
    });

    it('refuses a stylesheet that is not there where it is linked, and one there that cannot be read or is not UTF-8', () => {
      const header = (href: string) => ({
        'components/header.html': `<link rel="stylesheet" href="${href}"><nav>Acme</nav>`
      });
      const absent = read({ header: BOTH.header }, header('/css/none.css'));
      const locked = read(
        { header: BOTH.header },
        { ...header('/css/site.css'), [site]: new Error('EACCES: permission denied') }
      );
      const latin1 = read(
        { header: BOTH.header },
        { ...header('/css/site.css'), [site]: Buffer.from([0x2e, 0x61, 0xe9]) }
      );

      expect(absent.shown([null])._unsafeUnwrapErr()).to.deep.equal([
        {
          kind: 'missingFile',
          file: FilePath.resolve(source, 'components/header.html'),
          settings: ['portal.brand.header'],
          line: 1,
          address: '/css/none.css',
          missing: { file: inStatic('css/none.css'), foundAs: null }
        }
      ]);
      expect(asSpelt(locked)._unsafeUnwrapErr()).to.deep.equal([
        {
          kind: 'unreadableStylesheet',
          file: inStatic('css/site.css'),
          settings: ['portal.brand.header'],
          reason: 'EACCES: permission denied'
        }
      ]);
      expect(asSpelt(latin1)._unsafeUnwrapErr()).to.deep.equal([
        { kind: 'notUtf8', file: inStatic('css/site.css'), settings: ['portal.brand.header'] }
      ]);
    });
  });
});
