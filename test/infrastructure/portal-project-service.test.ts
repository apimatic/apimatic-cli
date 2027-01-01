import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import semver from 'semver';
import sinon from 'sinon';
import { FileService } from '../../src/infrastructure/file-service';
import {
  COPIED_DEPENDENCIES,
  LINKED_DEPENDENCIES,
  PortalProjectService,
  TEMPLATE_DEPENDENCIES
} from '../../src/infrastructure/portal-project-service';
import { GENERATED_INCLUDES_DIRECTORY_NAME } from '../../src/types/portal/page-fragments';
import { DirectoryPath } from '../../src/types/file/directoryPath';
import { FileName } from '../../src/types/file/fileName';
import { FilePath } from '../../src/types/file/filePath';
import { CodeSampleCatalog, CodeSampleCatalogs } from '../../src/types/portal/code-samples';
import { Endpoint } from '../../src/types/portal/endpoint';
import { GENERATED_DIRECTORY_NAME, GeneratedPages } from '../../src/types/portal/generated-pages';
import { PortalConfig, PortalIdentity } from '../../src/types/portal/portal-config';
import { PortalArtifacts } from '../../src/types/portal/portal-artifacts';
import { PortalLanguages } from '../../src/types/portal/portal-languages';
import { HtmlFrame, PortalFrame, PortalSource } from '../../src/types/portal/portal-source';
import { PortalStylesheet } from '../../src/types/portal/portal-stylesheet';
import { Language } from '../../src/types/sdk/generate';

const NO_ARTIFACTS = PortalArtifacts.none();

const NO_FRAME: PortalFrame = { header: null, footer: null };
const framed = (html: PortalFrame = NO_FRAME): HtmlFrame => ({ html, notices: [], fontFaces: [], stylesheets: [] });

describe('PortalProjectService', () => {
  const service = new PortalProjectService();
  let root: string;
  let project: DirectoryPath;

  const configFor = (block: object) => PortalConfig.fromBlock(block, null)._unsafeUnwrap();

  const pagesFor = (languages: Record<string, object> = { typescript: {} }, plugin = false) =>
    GeneratedPages.of(PortalLanguages.fromBlock(languages, [])._unsafeUnwrap(), plugin ? { kind: 'bundled', shipsMcp: false } : null);

  /** What `portal serve` passes on an edit: the block, and the pages the default source generates. */
  const settingsFor = (config: PortalConfig, generatedPages = pagesFor(), frame: PortalFrame = NO_FRAME) => ({
    config,
    generatedPages,
    htmlFiles: [],
    frame: framed(frame),
    filesFromStatic: []
  });

  /** Every file in the generated directory, relative to it. */
  const generatedFiles = () => {
    const directory = path.join(project.toString(), GENERATED_DIRECTORY_NAME);
    return fs
      .readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
      .sort();
  };

  const sourceFor = (overrides: Partial<PortalSource> = {}): PortalSource => ({
    config: configFor({ site: { name: 'My API' } }),
    generatedPages: pagesFor(),
    htmlFiles: [],
    frame: framed(),
    filesFromStatic: [],
    suggestedSite: null,
    specs: [
      {
        slug: 'calculator',
        file: new FilePath(new DirectoryPath(root).join('spec'), new FileName('api.json')),
        endpoints: []
      }
    ],
    specDirectory: new DirectoryPath(root).join('spec'),
    unmergedSpecs: [],
    leftOutSpecs: [],
    contentDirectory: null,
    staticDirectory: null,
    shadowedFiles: [],
    contentNotices: {
      hiddenPages: [],
      unpublishedPages: [],
      unreadIncludes: [],
      ignoredNavigationFiles: [],
      sharedTabNames: [],
      noTabsListed: undefined,
      unseenHomeTitle: undefined,
      pageHtml: []
    },
    ...overrides
  });

  const readConfig = () => JSON.parse(fs.readFileSync(path.join(project.toString(), 'portal.config.json'), 'utf8'));
  const readIdentity = () =>
    JSON.parse(fs.readFileSync(path.join(project.toString(), 'portal.identity.json'), 'utf8')) as PortalIdentity;
  const frameFile = () => path.join(project.toString(), 'portal.frame.json');
  const readFrame = () => JSON.parse(fs.readFileSync(frameFile(), 'utf8')) as PortalFrame;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-project-'));
    project = new DirectoryPath(root).join('build');
    fs.mkdirSync(project.toString(), { recursive: true });
  });

  afterEach(() => {
    sinon.restore();
    // Node's own removal deletes the links, never what they point at. A shell recursive
    // delete would follow a junction on Windows and empty the CLI's own node_modules.
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('reports no runtime problem with the dependencies installed', () => {
    expect(service.runtimeProblem()).to.be.null;
  });

  // The launcher's check is the only Node version gate, so a template dependency that raises its own
  // floor above the CLI's must raise `engines.node` with it rather than crash inside Vite.
  it('supports only Node versions every template dependency supports', () => {
    const readManifest = (directory: string) =>
      JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    const supported = readManifest('.').engines.node;

    for (const dependency of TEMPLATE_DEPENDENCIES) {
      const required = readManifest(path.join('node_modules', dependency)).engines?.node;
      if (required !== undefined) {
        expect(semver.subset(supported, required), `${dependency} needs Node ${required}`).to.be.true;
      }
    }
  });

  describe('prepare', () => {
    it('installs every dependency the template imports, resolved to a real package', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      const modules = path.join(project.toString(), 'node_modules');
      const installed = fs
        .readdirSync(modules, { withFileTypes: true })
        .flatMap((entry) =>
          entry.name.startsWith('@')
            ? fs.readdirSync(path.join(modules, entry.name)).map((nested) => `${entry.name}/${nested}`)
            : [entry.name]
        );

      expect(installed).to.include.members(['react', 'vite', 'fumadocs-ui', '@tanstack/react-start']);
      for (const name of installed) {
        // Each entry must reach that package's own manifest, not merely exist.
        const manifest = JSON.parse(fs.readFileSync(path.join(modules, name, 'package.json'), 'utf8'));
        expect(manifest.name, `${name} resolves to the wrong package`).to.equal(name);
      }
    });

    // Vite refuses an 8.3 short name outright, and compares the real path against its allow list.
    it('links each dependency, and names the Vite binary, by its real path', async () => {
      const prepared = (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      for (const name of LINKED_DEPENDENCIES) {
        const link = path.join(project.toString(), 'node_modules', name);
        expect(path.resolve(fs.readlinkSync(link)), name).to.equal(fs.realpathSync.native(link));
      }
      const binary = prepared.viteBinary.toString();
      expect(binary).to.equal(fs.realpathSync.native(binary));
    });

    // Linked, their `url()`s would resolve from the CLI's install, which may be on another drive.
    it('copies the font packages into the project instead of linking them', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      for (const name of COPIED_DEPENDENCIES) {
        const directory = path.join(project.toString(), 'node_modules', name);
        expect(fs.lstatSync(directory).isSymbolicLink(), `${name} is linked`).to.be.false;
        expect(fs.readdirSync(path.join(directory, 'files')).some((file) => file.endsWith('.woff2'))).to.be.true;
      }
    });

    it('copies the template rather than moving it', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      expect(fs.existsSync(path.join(process.cwd(), 'portal-template', 'vite.config.ts'))).to.be.true;
      expect(fs.existsSync(path.join(project.toString(), 'vite.config.ts'))).to.be.true;
    });

    it('writes the specs and the directories into the build-only config', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      const config = readConfig();
      expect(Object.keys(config).sort()).to.deep.equal([
        'base',
        'codeSamples',
        'contentDir',
        'downloadsDir',
        'generatedDir',
        'specDir',
        'specs',
        'staticDir'
      ]);
      expect(Object.keys(config.specs)).to.deep.equal(['calculator']);
      expect(config.specs.calculator).to.contain('api.json');
      // A spec in a merged folder may refer to parts in another folder of `spec/`, which the preview reloads on too.
      expect(config.specDir).to.equal(new DirectoryPath(root).join('spec').toPosix());
    });

    it('builds the portal under the path of its address', async () => {
      const config = configFor({ site: { name: 'My API', url: 'https://example.com/Docs/v2.1/' } });

      (await service.prepare(project, sourceFor({ config }), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readConfig().base).to.equal('/Docs/v2.1/');
    });

    it('builds the portal at the root when it has no address', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readConfig().base).to.equal('/');
    });

    it('writes the generated pages into the project, and names their directory in the build-only config', async () => {
      (
        await service.prepare(project, sourceFor({ generatedPages: pagesFor({ typescript: {} }, true) }), NO_ARTIFACTS)
      )._unsafeUnwrap();

      expect(generatedFiles()).to.deep.equal([
        'context-plugin/index.mdx',
        'context-plugin/nav.json',
        'sdks/index.mdx',
        'sdks/nav.json',
        'sdks/typescript.mdx'
      ]);
      expect(readConfig().generatedDir).to.equal(
        path.join(project.toString(), GENERATED_DIRECTORY_NAME).split(path.sep).join('/')
      );
    });

    it('writes what the browser is told into a file of its own', async () => {
      const config = configFor({
        site: { name: 'My API', url: 'https://docs.example.com', description: 'Docs for it' },
        brand: { logo: 'static/images/logo.png' }
      });

      (await service.prepare(project, sourceFor({ config }), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readIdentity()).to.deep.equal(config.identity());
      expect(readIdentity().logo).to.deep.equal({ light: '/images/logo.png', dark: '/images/logo.png' });
      expect(readIdentity().siteUrl).to.equal('https://docs.example.com');
    });

    // The browser bundle imports these whole, so a path from this machine in one would be
    // published to every visitor.
    it('keeps every path from this machine out of what the browser is told', async () => {
      const contentDirectory = new DirectoryPath(root).join('content');
      fs.mkdirSync(contentDirectory.toString(), { recursive: true });

      (await service.prepare(project, sourceFor({ contentDirectory }), NO_ARTIFACTS))._unsafeUnwrap();

      for (const file of ['portal.identity.json', 'src/lib/source.ts', 'src/styles/app.css']) {
        const contents = fs.readFileSync(path.join(project.toString(), file), 'utf8');
        expect(contents, file).to.not.contain(root.split(path.sep).join('/'));
        expect(contents, file).to.not.contain(JSON.stringify(root).slice(1, -1));
      }
      expect(fs.readFileSync(path.join(project.toString(), 'portal.identity.json'), 'utf8')).to.not.contain('specs');
    });

    it('writes the stylesheet the block describes beside the one that imports it', async () => {
      const config = configFor({
        site: { name: 'My API' },
        brand: { colors: { primary: '#1d4ed8' } }
      });

      (await service.prepare(project, sourceFor({ config }), NO_ARTIFACTS))._unsafeUnwrap();

      const styles = path.join(project.toString(), 'src/styles');
      expect(fs.readFileSync(path.join(styles, 'theme.css'), 'utf8')).to.equal(
        PortalStylesheet.of(config, []).toString()
      );
      expect(fs.readFileSync(path.join(styles, 'app.css'), 'utf8')).to.contain("@import './theme.css';");
    });

    it('tells the browser whether the bar shows the logo and the name', async () => {
      const config = configFor({ site: { name: 'My API' }, navigation: { showLogoAndName: false } });

      (await service.prepare(project, sourceFor({ config }), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readIdentity().showLogoAndName).to.be.false;
    });

    it('writes the header and the footer for the root route to import', async () => {
      const header = '<style>a { color: red; }</style>\n<nav><a href="/">Acme</a></nav>\n';
      const footer = '<p>(c) Acme</p>\n';

      (await service.prepare(project, sourceFor({ frame: framed({ header, footer }) }), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readFrame()).to.deep.equal({ header, footer });
      const route = fs.readFileSync(path.join(project.toString(), 'src/routes/__root.tsx'), 'utf8');
      expect(route).to.contain("from '../../portal.frame.json'");
    });

    // The root route imports the file whether or not it holds anything, and a build fails on an import it cannot find.
    it('writes the frame file with no header and no footer, too', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readFrame()).to.deep.equal(NO_FRAME);
    });

    it('leaves no identity placeholder in the module the browser receives', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      const module = fs.readFileSync(path.join(project.toString(), 'src/lib/portal.ts'), 'utf8');
      expect(module).to.not.contain('__APIMATIC_');
      expect(module).to.contain("from '../../portal.identity.json'");
    });

    // The dev server compares a file's real path against its allow list, which names this directory.
    it('names the static directory by its real path, when the source is reached through a link', async () => {
      const real = path.join(root, 'real');
      fs.mkdirSync(path.join(real, 'static'), { recursive: true });
      fs.symlinkSync(real, path.join(root, 'linked'), 'junction');
      const staticDirectory = new DirectoryPath(root).join('linked', 'static');

      (await service.prepare(project, sourceFor({ staticDirectory }), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readConfig().staticDir).to.equal(
        path.join(fs.realpathSync.native(real), 'static').split(path.sep).join('/')
      );
    });

    it('reports no static directory when the project has none', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readConfig().staticDir).to.be.null;
    });

    it('creates an empty content directory when the project has none, so the build has one to read', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      const config = readConfig();
      expect(fs.existsSync(config.contentDir)).to.be.true;
      expect(fs.readdirSync(config.contentDir)).to.be.empty;
    });

    it('creates the generated directories with nothing to write into them, so the build has both to read', async () => {
      const generatedPages = pagesFor();
      sinon.stub(generatedPages, 'pages').returns([]);
      sinon.stub(generatedPages, 'navigationFiles').returns([]);

      (await service.prepare(project, sourceFor({ generatedPages }), NO_ARTIFACTS))._unsafeUnwrap();

      expect(fs.readdirSync(path.join(project.toString(), GENERATED_DIRECTORY_NAME))).to.be.empty;
      expect(fs.readdirSync(path.join(project.toString(), GENERATED_INCLUDES_DIRECTORY_NAME))).to.be.empty;
    });
  });

  describe('code samples', () => {
    const withCatalogs = new PortalArtifacts(
      new CodeSampleCatalogs([
        CodeSampleCatalog.fromJson(Language.TYPESCRIPT, {
          paths: { '/pets': { GET: { Example: 'await client.pets.list();' } } },
          webhooks: {}
        }) as CodeSampleCatalog
      ]),
      new Map(),
      new Map(),
      undefined
    );

    const LIST_PETS = { lang: 'typescript', label: 'TypeScript', sources: { Example: 'await client.pets.list();' } };

    /** Two specs in folders of their own, both declaring `GET /pets`. */
    const sharingSource = () => {
      const spec = new DirectoryPath(root).join('spec');
      return sourceFor({
        specs: ['alpha', 'beta'].map((folder) => ({
          slug: folder,
          file: new FilePath(spec.join(folder), new FileName('openapi.json')),
          endpoints: [new Endpoint('get', '/pets')]
        }))
      });
    };

    const writtenSamples = () => JSON.parse(fs.readFileSync(readConfig().codeSamples, 'utf8'));

    it('writes the samples beside the configuration, keyed by path and method, and names them in it', async () => {
      (await service.prepare(project, sourceFor(), withCatalogs))._unsafeUnwrap();

      const config = readConfig();
      expect(config.codeSamples).to.equal(path.join(project.toString(), 'code-samples.json').split(path.sep).join('/'));
      expect(writtenSamples()).to.deep.equal({ paths: { '/pets': { GET: [LIST_PETS] } }, specs: {} });
    });

    // The samples hold one per method and path, which would be another API's call on all but one of the pages.
    it('leaves out the samples of an operation more than one spec declares', async () => {
      (await service.prepare(project, sharingSource(), withCatalogs))._unsafeUnwrap();

      expect(writtenSamples()).to.deep.equal({ paths: {}, specs: {} });
    });

    it("writes each spec's own samples under its slug when the run files them by spec", async () => {
      const filed = new PortalArtifacts(
        new CodeSampleCatalogs([
          CodeSampleCatalog.fromJson(Language.TYPESCRIPT, {
            paths: { '/pets': { GET: { Example: 'await client.pets.list();' } } },
            specs: {
              'alpha/openapi.json': { paths: { '/pets': { GET: { Example: 'await client.pets.list();' } } } },
              'beta/openapi.json': { paths: { '/pets': { GET: { Example: 'await client.stock.list();' } } } }
            }
          }) as CodeSampleCatalog
        ]),
        new Map(),
        new Map(),
        undefined
      );

      (await service.prepare(project, sharingSource(), filed))._unsafeUnwrap();

      expect(writtenSamples()).to.deep.equal({
        paths: {},
        specs: {
          alpha: { '/pets': { GET: [LIST_PETS] } },
          beta: { '/pets': { GET: [{ ...LIST_PETS, sources: { Example: 'await client.stock.list();' } }] } }
        }
      });
    });

    it('points each spec at its own file, samples or not', async () => {
      const source = sourceFor();

      (await service.prepare(project, source, withCatalogs))._unsafeUnwrap();

      expect(readConfig().specs.calculator).to.equal(source.specs[0].file.toString().split(path.sep).join('/'));
    });
    it('names no samples when there are none', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readConfig().codeSamples).to.be.null;
      expect(fs.existsSync(path.join(project.toString(), 'code-samples.json'))).to.be.false;
    });
  });

  describe('downloads', () => {
    const downloaded = (name: string, contents: string): FilePath => {
      const file = path.join(root, name);
      fs.writeFileSync(file, contents);
      return FilePath.create(file)!;
    };

    const downloadsFile = (...parts: string[]) => path.join(project.toString(), 'downloads', ...parts);

    it('lays out one archive per language and the plugin inside the project, and names them in the config', async () => {
      const artifacts = new PortalArtifacts(
        new CodeSampleCatalogs([]),
        new Map([
          ['csharp', downloaded('a.zip', 'PK csharp')],
          ['python', downloaded('b.zip', 'PK python')]
        ]),
        new Map(),
        downloaded('c.zip', 'PK plugin')
      );

      (await service.prepare(project, sourceFor(), artifacts))._unsafeUnwrap();

      expect(fs.readFileSync(downloadsFile('sdk', 'csharp.zip'), 'utf8')).to.equal('PK csharp');
      expect(fs.readFileSync(downloadsFile('sdk', 'python.zip'), 'utf8')).to.equal('PK python');
      expect(fs.readFileSync(downloadsFile('plugin.zip'), 'utf8')).to.equal('PK plugin');
      expect(readConfig().downloadsDir).to.equal(downloadsFile().split(path.sep).join('/'));
    });

    it('offers no SDK directory for a run that carried only the plugin', async () => {
      const artifacts = new PortalArtifacts(
        new CodeSampleCatalogs([]),
        new Map(),
        new Map(),
        downloaded('c.zip', 'PK plugin')
      );

      (await service.prepare(project, sourceFor(), artifacts))._unsafeUnwrap();

      expect(fs.readdirSync(downloadsFile())).to.deep.equal(['plugin.zip']);
    });

    it('names no downloads when the run carried none', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readConfig().downloadsDir).to.be.null;
      expect(fs.existsSync(downloadsFile())).to.be.false;
    });
  });

  // Beside the generated pages rather than among them, where each would be taken for a page.
  describe('the Markdown the generated pages include', () => {
    const includesFile = (...parts: string[]) =>
      fs.readFileSync(path.join(project.toString(), GENERATED_INCLUDES_DIRECTORY_NAME, ...parts), 'utf8');

    it("writes each language's SDK docs", async () => {
      const artifacts = new PortalArtifacts(
        new CodeSampleCatalogs([]),
        new Map(),
        new Map([['typescript', '## Installation\n\nnpm install calc']]),
        undefined
      );

      (await service.prepare(project, sourceFor(), artifacts))._unsafeUnwrap();

      expect(includesFile('sdk-docs', 'typescript.md')).to.equal('## Installation\n\nnpm install calc\n');
      expect(generatedFiles()).to.not.include('sdk-docs/typescript.md');
    });
  });

  // `portal serve` brings the copy in line with each save a build would accept.
  describe('the copy of content/ the project reads', () => {
    let content: DirectoryPath;
    const copy = () => project.join('content');

    const writeIn = (directory: DirectoryPath, relative: string, contents: string) => {
      const target = path.join(directory.toString(), relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
    };
    const readCopy = (relative: string) => fs.readFileSync(path.join(copy().toString(), relative), 'utf8');
    const filesIn = (directory: DirectoryPath) =>
      fs
        .readdirSync(directory.toString(), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(directory.toString(), path.join(entry.parentPath, entry.name)))
        .map((file) => file.split(path.sep).join('/'))
        .sort();
    const pageIn = (...relative: string[]) =>
      new FilePath(content.join(...relative.slice(0, -1)), new FileName(relative[relative.length - 1]));

    beforeEach(() => {
      content = new DirectoryPath(root).join('src', 'content');
      writeIn(content, 'index.md', '# Home');
      writeIn(content, 'guides/intro.md', '# Intro');
      writeIn(content, 'logo.png', 'png');
      writeIn(content, '.drafts/notes.md', '# Draft');
      writeIn(content, 'node_modules/pkg/README.md', '# Readme');
    });

    const prepareCopy = async () =>
      (await service.prepare(project, sourceFor({ contentDirectory: content }), NO_ARTIFACTS))._unsafeUnwrap();

    // A build lists the pages once, when it starts, so the copy has to be whole by then.
    it('is made while the project is prepared, of every file but those the build never reads', async () => {
      await prepareCopy();

      expect(readConfig().contentDir).to.equal(copy().toString().split(path.sep).join('/'));
      expect(filesIn(copy())).to.deep.equal(['guides/intro.md', 'index.md', 'logo.png']);
    });

    // A save after the check was not checked, and could be the half-typed one the copy exists to keep out.
    it('takes each checked page as it was checked, and every other file as it is on disk', async () => {
      await prepareCopy();
      writeIn(content, 'index.md', '{ half typed');
      writeIn(content, 'logo.png', 'a new logo');
      writeIn(content, 'guides/diagram.svg', '<svg/>');
      fs.rmSync(path.join(content.toString(), 'guides', 'intro.md'));

      const applied = await service.applyContent(project, content, [
        { file: pageIn('index.md'), contents: '# Home, as checked' }
      ]);

      expect(applied.isOk()).to.be.true;
      expect(readCopy('index.md')).to.equal('# Home, as checked');
      expect(readCopy('logo.png')).to.equal('a new logo');
      expect(filesIn(copy())).to.deep.equal(['guides/diagram.svg', 'index.md', 'logo.png']);
    });

    // Windows and macOS take the two names for one file, so the page just written must not be deleted as the old one.
    it('keeps a page renamed only in its capitals, under its new name', async () => {
      await prepareCopy();
      fs.renameSync(pageIn('guides', 'intro.md').toString(), pageIn('guides', 'Intro.md').toString());

      const applied = await service.applyContent(project, content, [
        { file: pageIn('guides', 'Intro.md'), contents: '# Intro' }
      ]);

      expect(applied.isOk()).to.be.true;
      expect(filesIn(copy())).to.deep.equal(['guides/Intro.md', 'index.md', 'logo.png']);
      expect(readCopy('guides/Intro.md')).to.equal('# Intro');
    });

    // Left empty, the old folder would keep its name on Windows and macOS, and its pages the old address.
    it('keeps the pages of a folder renamed only in its capitals, under its new name', async () => {
      await prepareCopy();
      fs.renameSync(path.join(content.toString(), 'guides'), path.join(content.toString(), 'Guides'));

      const applied = await service.applyContent(project, content, [
        { file: pageIn('Guides', 'intro.md'), contents: '# Intro' }
      ]);

      expect(applied.isOk()).to.be.true;
      expect(filesIn(copy())).to.deep.equal(['Guides/intro.md', 'index.md', 'logo.png']);
    });

    it('takes a file in place of a folder of the same name', async () => {
      await prepareCopy();
      const guides = path.join(content.toString(), 'guides');
      fs.rmSync(guides, { recursive: true });
      fs.writeFileSync(guides, 'a file');

      expect((await service.applyContent(project, content, [])).isOk()).to.be.true;
      expect(filesIn(copy())).to.deep.equal(['guides', 'index.md', 'logo.png']);
    });

    // The dev server reloads the pages of whatever is written, so an unchanged file is left alone.
    it('writes nothing that did not change', async () => {
      await prepareCopy();
      const before = filesIn(copy()).map((file) => fs.statSync(path.join(copy().toString(), file)).mtimeMs);
      await new Promise((resolve) => setTimeout(resolve, 50));

      await service.applyContent(project, content, [
        { file: pageIn('index.md'), contents: '# Home' },
        { file: pageIn('guides', 'intro.md'), contents: '# Intro' }
      ]);

      const after = filesIn(copy()).map((file) => fs.statSync(path.join(copy().toString(), file)).mtimeMs);
      expect(after).to.deep.equal(before);
    });

    it('says why when the copy cannot be brought in line', async () => {
      await prepareCopy();
      const page = path.join(copy().toString(), 'guides', 'intro.md');
      fs.rmSync(page);
      fs.mkdirSync(page);

      const applied = await service.applyContent(project, content, [
        { file: pageIn('guides', 'intro.md'), contents: '# Intro' }
      ]);

      expect(applied._unsafeUnwrapErr()).to.be.a('string').and.not.be.empty;
    });
  });

  describe('applyConfig', () => {
    const themeFile = () => path.join(project.toString(), 'src/styles/theme.css');
    const identityFile = () => path.join(project.toString(), 'portal.identity.json');

    it('writes the vendors, the consent mode and the events a config holds, and no vendor or event from one without analytics', async () => {
      const config = configFor({
        site: { name: 'My API' },
        insights: {
          analytics: {
            googleTagManager: { containerId: 'GTM-ABC123' },
            googleAnalytics: { measurementId: 'G-ABC123' },
            googleConsentMode: { default: 'denied' }
          }
        }
      });
      (await service.prepare(project, sourceFor({ config: config.withoutAnalytics() }), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readIdentity().analytics).to.deep.equal({
        googleTagManager: null,
        googleAnalytics: null,
        googleConsentMode: { default: 'denied' },
        keepQueryParams: [],
        events: 'off'
      });

      expect((await service.applyConfig(project, settingsFor(config)))._unsafeUnwrap()).to.be.true;

      expect(readIdentity().analytics).to.deep.equal({
        googleTagManager: { containerId: 'GTM-ABC123', environment: null },
        googleAnalytics: { measurementId: 'G-ABC123' },
        googleConsentMode: { default: 'denied' },
        keepQueryParams: [],
        events: 'on'
      });
    });

    it('writes the listed scripts in order, and the new list when a save changes it', async () => {
      const setup = { src: 'https://cdn.example.com/setup.js' };
      const widget = { src: 'https://cdn.example.com/widget.js' };
      const listing = (scripts: object[]) =>
        configFor({
          site: { name: 'My API' },
          scripts: scripts.map((script) => ({ ...script, category: 'functional' }))
        });
      (await service.prepare(project, sourceFor({ config: listing([setup, widget]) }), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readIdentity().scripts).to.deep.equal([setup, widget]);

      expect((await service.applyConfig(project, settingsFor(listing([widget]))))._unsafeUnwrap()).to.be.true;

      expect(readIdentity().scripts).to.deep.equal([widget]);
    });

    it('writes only the scripts a config without analytics keeps, and every script from the whole config', async () => {
      const banner = { src: 'https://cdn.example.com/banner.js' };
      const counter = { src: 'https://cdn.example.com/counter.js' };
      const config = configFor({
        site: { name: 'My API' },
        scripts: [
          { ...banner, category: 'necessary' },
          { ...counter, category: 'analytics' }
        ]
      });
      (await service.prepare(project, sourceFor({ config: config.withoutAnalytics() }), NO_ARTIFACTS))._unsafeUnwrap();

      expect(readIdentity().scripts).to.deep.equal([banner]);

      expect((await service.applyConfig(project, settingsFor(config)))._unsafeUnwrap()).to.be.true;

      expect(readIdentity().scripts).to.deep.equal([banner, counter]);
    });

    it('writes nothing, and says so, when the block makes the same site', async () => {
      const config = configFor({ site: { name: 'My API' }, brand: { colors: { primary: '#1d4ed8' } } });
      (await service.prepare(project, sourceFor({ config }), NO_ARTIFACTS))._unsafeUnwrap();
      const before = [fs.statSync(themeFile()).mtimeMs, fs.statSync(identityFile()).mtimeMs];

      // Written differently, read the same: the comparison is of what the preview shows.
      const same = configFor({
        site: { name: 'My API' },
        brand: { colors: { primary: '#1d4ed8' } },
        ai: { pageActions: true }
      });
      const applied = await service.applyConfig(project, settingsFor(same));

      expect(applied._unsafeUnwrap()).to.be.false;
      expect([fs.statSync(themeFile()).mtimeMs, fs.statSync(identityFile()).mtimeMs]).to.deep.equal(before);
    });

    it('rewrites both files for a brand change, to what a fresh build would write', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();
      const config = configFor({
        site: { name: 'My API' },
        brand: { colors: { primary: '#1d4ed8' }, colorMode: 'dark' }
      });

      expect((await service.applyConfig(project, settingsFor(config)))._unsafeUnwrap()).to.be.true;

      expect(fs.readFileSync(themeFile(), 'utf8')).to.equal(PortalStylesheet.of(config, []).toString());
      expect(readIdentity()).to.deep.equal(config.identity());
    });

    it('leaves the stylesheet alone when only what the browser is told changes', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();
      const before = fs.statSync(themeFile()).mtimeMs;

      const renamed = configFor({ site: { name: 'Renamed API' } });
      expect((await service.applyConfig(project, settingsFor(renamed)))._unsafeUnwrap()).to.be.true;

      expect(readIdentity().name).to.equal('Renamed API');
      expect(fs.statSync(themeFile()).mtimeMs).to.equal(before);
    });

    it('rewrites the frame file for a part that changed, and leaves it alone when neither did', async () => {
      const { config } = sourceFor();
      const applying = (frame: PortalFrame) => service.applyConfig(project, settingsFor(config, pagesFor(), frame));
      const written: PortalFrame = { header: '<nav>Acme</nav>', footer: '<p>(c) Acme</p>' };
      (await service.prepare(project, sourceFor({ frame: framed(written) }), NO_ARTIFACTS))._unsafeUnwrap();
      const before = fs.statSync(frameFile()).mtimeMs;

      expect((await applying({ ...written }))._unsafeUnwrap()).to.be.false;
      expect(fs.statSync(frameFile()).mtimeMs).to.equal(before);

      const renamed: PortalFrame = { ...written, footer: '<p>(c) Acme Inc.</p>' };
      expect((await applying(renamed))._unsafeUnwrap()).to.be.true;
      expect(readFrame()).to.deep.equal(renamed);

      expect((await applying(NO_FRAME))._unsafeUnwrap()).to.be.true;
      expect(readFrame()).to.deep.equal(NO_FRAME);
    });

    // The dev server is watching the three files, and could read one truncated before it is written.
    it('replaces each file whole rather than writing it in place', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();
      const replace = sinon.spy(FileService.prototype, 'replaceContents');
      const write = sinon.spy(FileService.prototype, 'writeContents');

      const config = configFor({ site: { name: 'Renamed API' }, brand: { colors: { primary: '#1d4ed8' } } });
      const settings = settingsFor(config, pagesFor(), { ...NO_FRAME, header: '<nav>Acme</nav>' });
      expect((await service.applyConfig(project, settings))._unsafeUnwrap()).to.be.true;

      expect(replace.args.map(([file]) => file.toString())).to.deep.equal([identityFile(), themeFile(), frameFile()]);
      expect(write.called).to.be.false;
    });

    // A file where the project's directories should be: nothing can be written beneath it.
    it('reports a project it cannot write into rather than throwing', async () => {
      const blocked = new DirectoryPath(root).join('blocked');
      fs.writeFileSync(blocked.toString(), '');

      const applied = await service.applyConfig(blocked, settingsFor(configFor({ site: { name: 'My API' } })));

      expect(applied.isErr()).to.be.true;
    });

    it('writes the page for a language added, and says so', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();
      const config = sourceFor().config;

      const applied = await service.applyConfig(project, settingsFor(config, pagesFor({ typescript: {}, python: {} })));

      expect(applied._unsafeUnwrap()).to.be.true;
      expect(generatedFiles()).to.include('sdks/python.mdx');
    });

    it('writes the context plugin folder for a plugin block added, and removes it with the block', async () => {
      (await service.prepare(project, sourceFor(), NO_ARTIFACTS))._unsafeUnwrap();
      const config = sourceFor().config;

      expect(
        (await service.applyConfig(project, settingsFor(config, pagesFor({ typescript: {} }, true))))._unsafeUnwrap()
      ).to.be.true;
      expect(generatedFiles()).to.include.members(['context-plugin/index.mdx', 'context-plugin/nav.json']);

      expect((await service.applyConfig(project, settingsFor(config)))._unsafeUnwrap()).to.be.true;
      expect(fs.existsSync(path.join(project.toString(), GENERATED_DIRECTORY_NAME, 'context-plugin'))).to.be.false;
    });
  });

  describe('childEnvironment', () => {
    it('passes no authentication key or VITE_ variable to the build', () => {
      process.env.APIMATIC_AUTH_KEY = 'secret';
      process.env.VITE_LEAKED = 'secret';
      try {
        const environment = service.childEnvironment();

        expect(environment).to.not.have.property('APIMATIC_AUTH_KEY');
        expect(Object.keys(environment).filter((name) => name.startsWith('VITE_'))).to.be.empty;
      } finally {
        delete process.env.APIMATIC_AUTH_KEY;
        delete process.env.VITE_LEAKED;
      }
    });

    it('raises the heap limit without discarding options the user set', () => {
      const original = process.env.NODE_OPTIONS;
      process.env.NODE_OPTIONS = '--enable-source-maps';
      try {
        expect(service.childEnvironment().NODE_OPTIONS).to.equal('--enable-source-maps --max-old-space-size=4096');
      } finally {
        if (original === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = original;
      }
    });

    it('leaves a heap limit the user set alone', () => {
      const original = process.env.NODE_OPTIONS;
      try {
        for (const set of ['--max-old-space-size=8192', '--enable-source-maps --max-old-space-size=8192']) {
          process.env.NODE_OPTIONS = set;
          expect(service.childEnvironment().NODE_OPTIONS, `NODE_OPTIONS was ${set}`).to.equal(set);
        }
      } finally {
        if (original === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = original;
      }
    });
  });
});
