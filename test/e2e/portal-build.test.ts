import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'node:module';
import { execa } from 'execa';
import { expect } from 'chai';
import { parse } from 'parse5';
import { PortalBuildService } from '../../src/infrastructure/portal-build-service';
import { PortalProjectService } from '../../src/infrastructure/portal-project-service';
import { PortalSourceContext } from '../../src/types/portal-source-context';
import { PortalContext } from '../../src/types/portal-context';
import { DirectoryPath } from '../../src/types/file/directoryPath';
import { FilePath } from '../../src/types/file/filePath';
import { CodeSampleCatalog, CodeSampleCatalogs } from '../../src/types/portal/code-samples';
import { PortalArtifacts } from '../../src/types/portal/portal-artifacts';
import { PortalBuildOptions } from '../../src/types/portal/portal-source';
import { Language } from '../../src/types/sdk/generate';
import { canonical } from '../../src/infrastructure/tmp-extensions';
import { apimaticLinks, attribute, childElements, elementsIn, feedbackAnswers, textOf } from '../helpers/html-tree';

// A real Vite build takes tens of seconds and needs every runtime dependency installed,
// so it stays out of the default run. CI switches it on for the platform matrix.
const enabled = process.env.APIMATIC_E2E === '1';

const CALCULATE_SAMPLE = 'const result = await calculator.calculate(OperationType.Sum, 4, 5);';
const CODE_SAMPLES = new CodeSampleCatalogs([
  CodeSampleCatalog.fromJson(Language.TYPESCRIPT, {
    paths: { '/{operation}': { GET: { Example: CALCULATE_SAMPLE } } }
  }) as CodeSampleCatalog
]);

/**
 * What a run delivers as TypeScript's SDK docs, with a brace and a tag in its prose: MDX would
 * read either as code, which is why the pages include the docs rather than hold them.
 */
const SDK_DOCS =
  '## Installation\n\nInstall it with npm; its objects look like {id: 1}.<br>Then build it.\n\n' +
  '```bash\nnpm install calc\n```\n\n## Quick Start\n\nCreate one client and reuse it.\n\n' +
  'Use **identical method names**, **(identical)** and *`code`* here.\n';

/** The prerendered server-function cache entries carrying the sidebar. */
function sidebarEntries(output: DirectoryPath): string[] {
  const cache = path.join(output.toString(), '__tsr/staticServerFnCache');
  return fs
    .readdirSync(cache)
    .map((name) => fs.readFileSync(path.join(cache, name), 'utf8'))
    .filter((text) => text.includes('"pageTree"'));
}

/**
 * The sidebar as Fumadocs' JSON. The entry holds it as a string, which the start plugin escapes as
 * JavaScript would, `<` included, before it writes the entry's own JSON.
 */
function sidebarOf(output: DirectoryPath): string {
  let sidebar: string | undefined;
  JSON.parse(sidebarEntries(output)[0], (_key, value: unknown) => {
    if (typeof value === 'string' && value.startsWith('{\\"type\\":\\"root\\"')) {
      sidebar = JSON.parse(`"${value.replaceAll('\\x3C', '<')}"`) as string;
    }
    return value;
  });
  expect(sidebar, 'no sidebar in the cache entry').to.not.be.undefined;
  return sidebar!;
}

interface BuiltPortal {
  root: string;
  project: DirectoryPath;
  output: DirectoryPath;
  /** What the build read: the fixture, or its copy when settings were added to it. */
  source: DirectoryPath;
}

interface Delivered {
  codeSampleCatalogs?: CodeSampleCatalogs;
  plugin?: boolean;
}

/** What `/portal-artifacts` would deliver for a fixture whose one language is TypeScript. */
function deliveredInto(
  directory: string,
  { codeSampleCatalogs = new CodeSampleCatalogs([]), plugin = false }: Delivered
) {
  fs.mkdirSync(directory, { recursive: true });
  const file = (name: string, contents: string) => {
    fs.writeFileSync(path.join(directory, name), contents);
    return FilePath.create(path.join(directory, name))!;
  };
  return new PortalArtifacts(
    codeSampleCatalogs,
    new Map([['typescript', file('typescript.zip', 'PK typescript')]]),
    new Map([['typescript', SDK_DOCS]]),
    plugin ? file('plugin.zip', 'PK plugin') : undefined
  );
}

/**
 * Resolves, prepares, builds and saves a fixture as `portal generate` does, with `settings` added to its `portal`
 * block. `options` is what the command's flags say, `--no-analytics` among them.
 */
async function buildFixture(
  name: string,
  delivered: Delivered = {},
  settings?: object,
  options: PortalBuildOptions = { analytics: true }
): Promise<BuiltPortal> {
  let fixture = new DirectoryPath(process.cwd()).join('test/resources/portal-inputs').join(name).join('src');
  const root = canonical(fs.mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-')));

  if (settings !== undefined) {
    // A copy, so the fixture the other suites read stays as it is.
    const copy = new DirectoryPath(root).join('src');
    fs.cpSync(fixture.toString(), copy.toString(), { recursive: true });
    const configFile = path.join(copy.toString(), 'apimatic.json');
    const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    fs.writeFileSync(configFile, JSON.stringify({ ...config, portal: { ...config.portal, ...settings } }));
    fixture = copy;
  }

  const source = (await new PortalSourceContext(fixture).resolve(options))._unsafeUnwrap();

  const project = new DirectoryPath(root).join('build');
  fs.mkdirSync(project.toString(), { recursive: true });
  const artifacts = source.generatedPages.needsArtifacts()
    ? deliveredInto(path.join(root, 'delivered'), delivered)
    : PortalArtifacts.none();
  expect(source.generatedPages.missingFrom(artifacts), 'the artifacts back every page').to.be.null;
  const prepared = (await new PortalProjectService().prepare(project, source, artifacts))._unsafeUnwrap();

  const build = await new PortalBuildService().build(prepared);
  if (build.isErr()) {
    throw new Error(`${build.error.message}\n${build.error.log.split('\n').slice(-20).join('\n')}`);
  }
  expect(build.value.pageCount).to.be.greaterThan(1);
  // Such a build passes, so a page of a fixture that stopped rendering would otherwise go unseen.
  expect(build.value.unrenderedPages, 'every page of the fixture rendered').to.deep.equal([]);

  const output = new DirectoryPath(root).join('portal');
  (await new PortalContext(output).save(build.value.output, false))._unsafeUnwrap();
  return { root, project, output, source: fixture };
}

function removeBuilt(built: BuiltPortal | undefined): void {
  if (built !== undefined) fs.rmSync(built.root, { recursive: true, force: true });
}

/**
 * One fixture built before a describe block's cases and removed after them, read through the
 * accessors, which resolve the build lazily since the hooks run after the block is declared.
 */
function portalBuilt(name: string, delivered: Delivered = {}, settings?: object, options?: PortalBuildOptions) {
  let built: BuiltPortal | undefined;
  const have = (): BuiltPortal => {
    if (built === undefined) throw new Error(`${name} is not built`);
    return built;
  };

  before(async () => {
    built = await buildFixture(name, delivered, settings, options);
  });

  after(() => removeBuilt(built));

  return {
    output: () => have().output,
    project: () => have().project,
    source: () => have().source,
    read: (relative: string) => fs.readFileSync(path.join(have().output.toString(), relative), 'utf8'),
    exists: (relative: string) => fs.existsSync(path.join(have().output.toString(), relative))
  };
}

const cardLink = (page: string, title: string): string | null =>
  new RegExp(`<a [^>]*href="([^"]*)"[^>]*><h3[^>]*>${title}</h3>`).exec(page)?.[1] ?? null;

/** What the shadow root of a header or footer file holds on a prerendered page, or null without one. */
const shadowRootOf = (page: string, id: 'portalHeader' | 'portalFooter'): string | null =>
  new RegExp(`<div id="${id}"><template shadowrootmode="open">([\\s\\S]*?)</template></div>`).exec(page)?.[1] ?? null;

/** Where each tab's link sits in a prerendered page's header, or -1 for a tab that is not there. */
const tabPositions = (page: string, tabs: [href: string, name: string][]): number[] =>
  tabs.map(([href, name]) => page.search(new RegExp(`href="${href}"[^>]*><span[^>]*>${name}</span></a>`)));

/** The layout puts the tab bar in the header, and the prerendered page carries it before any script runs. */
function expectTabsInOrder(page: string, tabs: [href: string, name: string][]): void {
  const positions = tabPositions(page, tabs);

  expect(
    positions.every((at) => at !== -1),
    'a tab is missing'
  ).to.be.true;
  expect(positions).to.deep.equal([...positions].sort((left, right) => left - right));
}

/**
 * Vite strips types without checking them, and nothing else in the repository imports the
 * routes and components, so this is the one place the template is held to its types. It runs
 * after a build because the build generates the route tree the router imports.
 */
async function typeCheck(project: DirectoryPath) {
  const require = createRequire(import.meta.url);
  const typesDirectory = path.join(project.toString(), 'node_modules', '@types');
  fs.mkdirSync(typesDirectory, { recursive: true });
  // React's types are development dependencies of the CLI, so the prepared project does not
  // link them the way it links the packages the build runs with.
  for (const name of ['react', 'react-dom']) {
    const target = path.dirname(require.resolve(`@types/${name}/package.json`));
    fs.symlinkSync(target, path.join(typesDirectory, name), process.platform === 'win32' ? 'junction' : 'dir');
  }

  // The bare `typescript` dependency is the linter's TypeScript 6 copy (see "TypeScript
  // toolchain" in .ai/instructions.md) and TypeScript 7 does not export its `bin` directory,
  // so reach the compiler `build` runs through its manifest.
  const manifest = require.resolve('@typescript/native/package.json');
  const tsc = path.join(path.dirname(manifest), require(manifest).bin.tsc);
  return execa(
    process.execPath,
    [tsc, '-p', path.join(project.toString(), 'tsconfig.json'), '--noEmit', '--pretty', 'false'],
    { cwd: project.toString(), reject: false, all: true }
  );
}

/** The browser's scripts, by name. */
const scriptsOf = (output: DirectoryPath) =>
  fs
    .readdirSync(path.join(output.toString(), 'assets'))
    .filter((name) => name.endsWith('.js'))
    .map((name) => ({ name, text: fs.readFileSync(path.join(output.toString(), 'assets', name), 'utf8') }));

/** By the setting's value: its name, and the defaults it queues, are in every build, with the setting or without. */
const startsGoogleTagsDenied = (output: DirectoryPath) =>
  scriptsOf(output).some(({ text }) => /googleConsentMode:\{default:["'`]denied["'`]\}/.test(text));

const stylesheetOf = (output: DirectoryPath) => {
  const assets = path.join(output.toString(), 'assets');
  return fs
    .readdirSync(assets)
    .filter((name) => name.endsWith('.css'))
    .map((name) => fs.readFileSync(path.join(assets, name), 'utf8'))
    .join('\n');
};

/** Every prerendered page, relative to the output. */
const pagesOf = (output: DirectoryPath) =>
  fs
    .readdirSync(output.toString(), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.html'))
    .map((entry) => path.relative(output.toString(), path.join(entry.parentPath, entry.name)));

/** The prerendered pages that show the feedback question, by its two answers. */
const pagesAsking = (output: DirectoryPath) =>
  pagesOf(output).filter(
    (page) => feedbackAnswers(parse(fs.readFileSync(path.join(output.toString(), page), 'utf8'))).length > 0
  );

(enabled ? describe : describe.skip)('portal build (end to end)', function () {
  this.timeout(10 * 60 * 1000);

  const portal = portalBuilt(
    'default',
    { codeSampleCatalogs: CODE_SAMPLES },
    {
      insights: {
        analytics: {
          googleTagManager: { containerId: 'GTM-E2ETEST' },
          googleAnalytics: { measurementId: 'G-E2ETEST' },
          googleConsentMode: { default: 'denied' }
        },
        feedback: { question: 'Did this page help?', maxLength: 255 }
      },
      seo: { googleSiteVerification: 'e2e-verification' },
      scripts: [
        { src: 'https://cdn.e2e.test/widget.js', category: 'necessary' },
        { src: 'static/js/widget.js', category: 'functional' }
      ]
    }
  );
  const { read, exists } = portal;

  it('writes a home page carrying the content page', () => {
    expect(exists('index.html')).to.be.true;
    expect(read('index.html')).to.contain('Hello from the fixture.');
  });

  // Addresses come from page slugs rather than tree position, so lifting the single
  // specification's section out of the sidebar must leave every operation where it was.
  it('writes a page per operation in the specification', () => {
    expect(exists('api/apimatic-calculator/simple-calculator/Calculate/index.html')).to.be.true;
  });

  it('ignores files in spec/ that are not specifications', () => {
    // APIMATIC-META.json sits beside the spec for SDK generation.
    expect(exists('api/apimatic-meta')).to.be.false;
  });

  it('copies the static directory to the site root', () => {
    expect(exists('images/logo.png')).to.be.true;
  });

  // Hosted at the root too, an `<img>` is bundled (remark-jsx-images.ts); a file this small is inlined.
  it("bundles an <img>'s file", () => {
    expect(read('authentication/index.html')).to.match(/<img[^>]* src="data:image\/svg\+xml,[^"]+"[^>]* width="48"/);
  });

  it('writes the not-found page static hosts serve for unknown paths', () => {
    expect(exists('404.html')).to.be.true;
  });

  it('writes the markdown companion the page actions fetch', () => {
    expect(read('index.md')).to.contain('Hello from the fixture.');
  });

  it('writes the one OAuth redirect URI every endpoint page authorizes through, kept out of search', () => {
    expect(read('oauth/callback/index.html')).to.contain('<meta name="robots" content="noindex"');
    // The provider's answer is in its address: the page it returns to must not get it as the referrer.
    expect(read('oauth/callback/index.html')).to.contain('<meta name="referrer" content="no-referrer"');
    // The page it returns to is noted in the browser's session storage, so the page is built to wait for it.
    expect(read('oauth/callback/index.html')).to.contain('Completing authorization…');
    expect(read('sitemap.xml')).to.not.contain('/oauth/callback');
  });

  it('writes a search index and the llms files', () => {
    expect(exists('api/search.json')).to.be.true;
    expect(read('llms.txt')).to.contain('Welcome');
  });

  it('searches the text inside a component, and none of its props', () => {
    const index = read('api/search.json');

    for (const text of ['Install it', 'Accordion body.', 'Second tab body.']) {
      expect(index).to.contain(text);
    }
    expect(index, 'the SDK pages').to.not.match(/SdkActions|packageUrl|__downloads/i);
    expect(index, "an author's page").to.not.match(/<(Accordion|Tab|Step)/);
  });

  // An expression in the text may need the reader's browser, so none is run for these.
  it('takes the search text, heading links and Markdown of a page from its source', () => {
    const [heading, text] = ['Expression {1 + 1}', 'An expression body, {2 + 2}.'];

    expect(read('api/search.json')).to.contain(heading).and.contain(text).and.contain('#expression-1--1');
    expect(read('guides/components.md')).to.contain(`## ${heading} [#expression-1--1]`).and.contain(text);
    expect(read('guides/components/index.html')).to.contain('id="expression-1--1"');
  });

  it('writes a sitemap and robots file naming the configured address', () => {
    expect(read('sitemap.xml')).to.contain('https://docs.test/api/apimatic-calculator/simple-calculator/Calculate');
    expect(read('robots.txt')).to.contain('Sitemap: https://docs.test/sitemap.xml');
  });

  it('marks each page canonical at its own address', () => {
    expect(read('index.html')).to.contain('<link rel="canonical" href="https://docs.test/"');
  });

  const pages = () => pagesOf(portal.output());

  it('tells the browser both vendor IDs in a script, and names the tag host in no prerendered page', () => {
    const scripts = scriptsOf(portal.output());
    expect(scripts.some(({ text }) => text.includes('GTM-E2ETEST') && text.includes('G-E2ETEST'))).to.be.true;
    // The loader itself, not only the identity file the IDs sit in.
    expect(scripts.some(({ text }) => text.includes('gtm.js?id=') && text.includes('/gtag/js?id='))).to.be.true;
    for (const page of pages()) {
      expect(read(page), page).to.not.contain('googletagmanager.com');
    }
  });

  it('tells the browser to start the Google tags as denied, in a script that holds the defaults it queues', () => {
    expect(startsGoogleTagsDenied(portal.output())).to.be.true;
    // The defaults themselves, by the one key of theirs that nothing else in the bundle names.
    expect(scriptsOf(portal.output()).some(({ text }) => text.includes('wait_for_update'))).to.be.true;
    for (const page of pages()) {
      expect(read(page), page).to.not.contain('wait_for_update');
    }
  });

  it('tells the browser each listed script in a script, ships the file one of them names, and names neither in a prerendered page', () => {
    const scripts = scriptsOf(portal.output());
    expect(
      scripts.some(({ text }) => text.includes('https://cdn.e2e.test/widget.js') && text.includes('/js/widget.js'))
    ).to.be.true;
    // The feed a listed script subscribes to, by the one message of its own that survives the build.
    expect(scripts.some(({ text }) => text.includes('window.apimatic.analytics.subscribe() takes a function.'))).to.be
      .true;
    expect(read('js/widget.js')).to.equal(
      fs.readFileSync(path.join(portal.source().toString(), 'static/js/widget.js'), 'utf8')
    );
    for (const page of pages()) {
      expect(read(page), page).to.not.contain('cdn.e2e.test');
      expect(read(page), page).to.not.contain('/js/widget.js');
    }
  });

  it('carries the verification meta on every prerendered page', () => {
    expect(pages()).to.have.length.greaterThan(3);
    for (const page of pages()) {
      expect(read(page), page).to.contain('<meta name="google-site-verification" content="e2e-verification"');
    }
  });

  it('prerenders every page whole, with no part left for a script to stream in', () => {
    for (const page of pages()) {
      // React marks a part it streams in later with a pending comment and a template the part replaces.
      expect(read(page), page).not.to.contain('<!--$?--><template id="B:');
    }
  });

  // The shell, and the not-found page copied from it, prerender no page to end; the 404 page has a test of its own.
  it('ends every prerendered page with the APIMatic logo, and leaves it off the sign-in callback', () => {
    const callback = path.join('oauth', 'callback', 'index.html');
    const prerendered = pages().filter((page) => !['_shell.html', '404.html', callback].includes(page));
    /** One badge, in the last element of the page's article, after its content and the previous and next cards. */
    const endsWithBadge = (page: string) => {
      const document = parse(read(page));
      const links = apimaticLinks(document);
      const article = elementsIn(document).find((element) => attribute(element, 'id') === 'nd-page');
      const last = article === undefined ? undefined : childElements(article).at(-1);
      return links.length === 1 && last !== undefined && elementsIn(last).includes(links[0]);
    };

    expect(prerendered).to.include(
      path.join('api', 'apimatic-calculator', 'simple-calculator', 'Calculate', 'index.html')
    );
    expect(prerendered.filter((page) => !endsWithBadge(page))).to.deep.equal([]);
    expect(apimaticLinks(parse(read(callback)))).to.deep.equal([]);
  });

  // A reader answers after the content, and the cards under it lead away from the page.
  it("asks the portal's own question under every page's content, above the previous and next cards and the logo", () => {
    const callback = path.join('oauth', 'callback', 'index.html');
    const without = ['_shell.html', '404.html', callback];
    const prerendered = pages().filter((page) => !without.includes(page));
    /** The last four parts of the page's article: its content, the question with neither answer chosen, the cards, the logo. */
    const asksAfterContent = (page: string) => {
      const document = parse(read(page));
      const article = elementsIn(document).find((element) => attribute(element, 'id') === 'nd-page');
      const [content, question, , badge] = article === undefined ? [] : childElements(article).slice(-4);
      const answers = feedbackAnswers(document);
      return (
        badge !== undefined &&
        (attribute(content, 'class') ?? '').split(' ').includes('prose') &&
        // The reasons, the comment box and the thanks come with an answer, so no prerendered page holds them.
        textOf(question) === 'Did this page help?YesNo' &&
        answers.length === 2 &&
        answers.every((answer) => elementsIn(question).includes(answer)) &&
        answers.every((answer) => attribute(answer, 'aria-pressed') === 'false') &&
        answers.every((answer) => attribute(answer, 'disabled') === null) &&
        apimaticLinks(badge).length === 1
      );
    };

    expect(prerendered).to.include(
      path.join('api', 'apimatic-calculator', 'simple-calculator', 'Calculate', 'index.html')
    );
    expect(prerendered.filter((page) => !asksAfterContent(page))).to.deep.equal([]);
    expect(pagesAsking(portal.output()).filter((page) => without.includes(page))).to.deep.equal([]);
  });

  it('tells the browser the question and the comment limit in a script', () => {
    expect(
      scriptsOf(portal.output()).some(
        ({ text }) => text.includes('Did this page help?') && text.includes('maxLength:255')
      )
    ).to.be.true;
  });

  it('prerenders the operation page’s playground header inside the element session replays skip', () => {
    const parts = read('api/apimatic-calculator/simple-calculator/Calculate/index.html').split(
      'data-portal-playground'
    );
    expect(parts, 'one element').to.have.length(2);
    // What Fumadocs' playground renders on the server: its header, with the method, the route and the trigger.
    expect(parts[1].slice(0, 2000)).to.match(/>GET<[\s\S]*\{operation\}[\s\S]*aria-haspopup="dialog"/);
    expect(parts[0].slice(parts[0].lastIndexOf('<div'))).to.contain('data-private=""');
  });

  it('prerenders the cURL sample, which follows what the reader types, inside an element session replays skip too', () => {
    // The marked element's one child, past React's own comment, is the sample's block, with the command in it.
    expect(read('api/apimatic-calculator/simple-calculator/Calculate/index.html')).to.match(
      /data-private="">(?:<!--.*?-->)*<figure(?:(?!<\/figure>)[\s\S])*>curl<[\s\S]*?> -X<[\s\S]*?> GET</
    );
  });

  it('renders the copy button of "Example Response" as the button[aria-live] its copies are reported by', () => {
    // Fumadocs' own button, in the card's header: after the title, before the header closes.
    expect(read('api/apimatic-calculator/simple-calculator/Calculate/index.html')).to.match(
      />Example Response<\/span>(?:(?!<\/div>)[\s\S])*<button[^>]*\baria-live=/
    );
  });

  it('lets both example cards shrink with their column, which Fumadocs keeps no taller than the window', () => {
    const shrinks = '[^>]*[" ]flex min-h-0 flex-col[" ][^>]*>';
    // Each box passes the height on: our layout, then the request card's tabs, open tab, marked element and block.
    const boxes = new RegExp(
      `@4xl:max-h-[^>]*><div${shrinks}[\\s\\S]*?<div${shrinks}<div(?=[^>]*role="tablist")[^>]*[" ]shrink-0[" ]` +
        `[\\s\\S]*?<div${shrinks}<div${shrinks}(?:<!--.*?-->)*<figure${shrinks}` +
        // The code scrolls in what the block has left.
        `(?:(?!</figure>)[\\s\\S])*?<div[^>]*[" ]overflow-auto[" ][^>]*[" ]min-h-0[" ]`
    );
    expect(read('api/apimatic-calculator/simple-calculator/Calculate/index.html')).to.match(boxes);
  });

  it('keeps the server-side specification loader out of the browser bundle', () => {
    const scripts = fs
      .readdirSync(path.join(portal.output().toString(), 'assets'))
      .filter((name) => name.endsWith('.js'));
    const offenders = scripts.filter((name) => read('assets/' + name).includes('Failed to resolve input'));
    expect(offenders).to.deep.equal([]);
  });

  /** Published files naming one of these build-machine directories, in any spelling. */
  const filesNaming = (...directories: string[]) => {
    // Three spellings of each: a bundler normalises separators either way, and a Windows
    // path embedded in a string literal has its backslashes escaped.
    const secrets = directories.flatMap((absolute) => {
      const native = absolute.replace(/\//g, '\\');
      return [native, native.replace(/\\/g, '\\\\'), absolute.replace(/\\/g, '/')];
    });

    const walk = (directory: string): string[] =>
      fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const child = path.join(directory, entry.name);
        return entry.isDirectory() ? walk(child) : [child];
      });

    return (
      walk(portal.output().toString())
        // Images and fonts cannot carry a path the build put there, and reading them as text
        // only invites a false match.
        .filter((file) => !/\.(png|jpe?g|gif|svg|ico|woff2?)$/i.test(file))
        .filter((file) => {
          const content = fs.readFileSync(file, 'utf8');
          return secrets.some((secret) => content.includes(secret));
        })
        .map((file) => path.relative(portal.output().toString(), file))
    );
  };

  // The `.server` split exists so the build machine's filesystem stays out of what is
  // published: `portal.server.ts` holds the absolute path of every specification, and the
  // prepared project's own location has no business in the output either.
  it('publishes neither the specification paths nor the project directory', () => {
    expect(filesNaming(portal.project().toString(), portal.source().join('spec').toString())).to.deep.equal([]);
  });

  // `defineDocs({ dir })` compiles its directory into the client bundle as the collection's
  // `base`, which is why the project reads a copy of the content by a relative name.
  it('publishes no absolute path from the build machine at all', () => {
    expect(filesNaming(portal.source().join('content').toString(), portal.source().toString())).to.deep.equal([]);
  });

  it('writes the sidebar tree to one cache file instead of into every page payload', () => {
    expect(sidebarEntries(portal.output())).to.have.length(1);
  });

  // The only end-to-end proof that `nav.json` reaches the build: the Vite glob, the macro's
  // `meta.files` restriction and the transformer over real on-disk storage. The folder is a tab
  // only because the file lists it, and the defaults would put the SDKs above the reference.
  it('orders the sidebar by nav.json, with the SDKs and the API reference where their tokens name them', () => {
    const tree = sidebarOf(portal.output());
    const order = ['Welcome', 'Authentication', 'Developer Guides', 'API Reference', 'SDKs'].map((name) =>
      tree.indexOf(`"${name}"`)
    );

    expect(
      order.every((at) => at !== -1),
      tree.slice(0, 600)
    ).to.be.true;
    expect(order).to.deep.equal([...order].sort((left, right) => left - right));
  });

  // With one specification the section's name only restates the portal title, so the level
  // is lifted away and the tag folders sit directly under the reference.
  it('leaves no section level in the sidebar for a single specification', () => {
    const tree = sidebarOf(portal.output());

    // The tag group, which the specification names; and the section, which is named after
    // the specification's file and is the level that should be gone.
    expect(tree).to.contain('"Simple Calculator"');
    expect(tree).to.not.contain('"Apimatic calculator"');
  });

  // The fixture's `content/guides/` is named by its `nav.json` rather than by its directory,
  // which is the only proof the title reaches a real build rather than the in-memory loader.
  it('names a folder from its nav.json instead of its directory', () => {
    const tree = sidebarOf(portal.output());

    expect(tree).to.contain('"Developer Guides"');
    expect(tree).to.not.contain('"Guides"');
  });

  it('ships only the syntax grammars a portal can contain', () => {
    // Shiki's full catalogue is some 400 chunks and ten megabytes of unused grammars.
    // `src/lib/shiki-bundle.ts` replaces it; this notices if that stops taking effect.
    const assets = fs.readdirSync(path.join(portal.output().toString(), 'assets'));
    const unusable = assets.filter((name) => /^(cobol|wolfram|emacs-lisp|abap|ballerina|apl)-/.test(name));

    expect(unusable, 'grammars for languages a portal cannot contain').to.deep.equal([]);
    expect(assets.length, 'asset count').to.be.below(150);
  });

  // Highlighting loads on demand; page code importing `shiki-bundle` would preload it on every page.
  it('leaves the highlighter out of what a page preloads', () => {
    expect(read('index.html')).to.not.contain('shiki-bundle');
  });

  it('carries the code samples placed on the operation into its page data', () => {
    const page = read('api/apimatic-calculator/simple-calculator/Calculate/index.html');

    expect(page).to.contain('x-apimatic-codeSamples');
    expect(page).to.contain('calculator.calculate(OperationType.Sum, 4, 5)');
  });

  it('keeps an operation page small', () => {
    const page = 'api/apimatic-calculator/simple-calculator/Calculate/index.html';
    expect(fs.statSync(path.join(portal.output().toString(), page)).size).to.be.below(100 * 1024);
  });

  it('type-checks against the packages it is built with', async () => {
    const result = await typeCheck(portal.project());

    expect(result.exitCode, result.all).to.equal(0);
  });

  it('renders the top level as tabs in the header, in the order nav.json gives, Home named by it', () => {
    expectTabsInOrder(read('index.html'), [
      ['/', 'Overview'],
      ['/guides/intro', 'Developer Guides'],
      ['/api/apimatic-calculator/simple-calculator/Calculate', 'API Reference'],
      ['/sdks', 'SDKs']
    ]);
  });

  // The fixture's `languages` block names TypeScript; the pages come from the shipped templates.
  it('writes the SDK pages, with the Markdown twins the page actions fetch', () => {
    expect(exists('sdks/index.html')).to.be.true;
    expect(exists('sdks/typescript/index.html')).to.be.true;
    expect(exists('sdks.md')).to.be.true;
    expect(read('sdks/typescript.md')).to.contain('# TypeScript SDK');
  });

  // The cards want the width a table of contents would take; the language pages keep theirs.
  it('lays the SDKs page out wide, and each language page as any other', () => {
    expect(read('sdks/index.html')).to.contain('data-full="true"');
    expect(read('sdks/typescript/index.html')).to.contain('data-full="false"');
  });

  // Included, so MDX reads them as Markdown: their brace and tag render rather than fail the build.
  it("carries each language's SDK docs, with their headings in the table of contents", () => {
    const page = read('sdks/typescript/index.html');

    expect(page).to.contain('its objects look like {id: 1}.<br/>Then build it.');
    expect(page).to.match(/<h2[^>]*id="installation"/);
    expect(page).to.contain('href="#quick-start"');
    expect(read('sdks/typescript.md')).to.contain('## Quick Start');
  });

  // The generated pages' blocks only: a guide's are its author's to title.
  it("heads each of the SDK docs' code blocks with its language, and leaves a guide's as written", () => {
    expect(read('sdks/typescript/index.html')).to.match(/<figcaption[^>]*>Terminal<\/figcaption>/);
    expect(read('sdks/typescript.md')).to.contain('```bash\nnpm install calc\n```');
    expect(read('guides/intro/index.html')).to.contain('<pre');
    expect(read('guides/intro/index.html')).to.not.contain('<figcaption');
  });

  // Dropped until now without a word: an .mdx page kept its tags, and a Markdown page lost them.
  it('shows the HTML written in a Markdown page, with its attributes', () => {
    const page = read('guides/html/index.html');

    expect(page).to.match(/<details[^>]*data-track="faq_opened"[^>]*data-track-section="billing"/);
    expect(page).to.contain('<summary>Is HTML shown?</summary>');
    expect(page).to.contain('<span data-track="term_seen">labelled span</span>');
    expect(page).to.contain('Markdown above the HTML.');
  });

  // `rehype-raw` drops a fence's meta, which is where its author's title is.
  it("keeps the title of a Markdown page's code block", () => {
    expect(read('guides/html/index.html')).to.match(/<figcaption[^>]*>install\.sh<\/figcaption>/);
  });

  // A script would run on a first load and never after a page change, and the title would stand in for the page's own.
  it('leaves a script and a title written in a Markdown page out of the page', () => {
    const page = read('guides/html/index.html');

    expect(page).to.not.contain('fromThePage');
    expect(page).to.not.contain('A pasted title');
    expect(page).to.match(/<title>HTML in a page[^<]*<\/title>/);
  });

  // React refuses a handler's text for a listener, and the page would not render at all.
  it('leaves an inline handler out of a Markdown page, and keeps its element', () => {
    const page = read('guides/html/index.html');

    expect(page).to.contain('<button type="button" data-track="cta_clicked">Start</button>');
    expect(page).to.not.contain('onclick');
  });

  // MDX stops the build over such a style, where the page built before its HTML was shown.
  it('leaves a style that is not CSS out of a Markdown page, and keeps its element', () => {
    expect(read('guides/html/index.html')).to.contain('<p>A style that is not CSS.</p>');
  });

  // React refuses such a name for a tag, and the page was written without its content.
  it('shows text in angle brackets that is no tag as text, in a Markdown page', () => {
    expect(read('guides/html/index.html')).to.contain('<p>Write to Jane &lt;jane@example.com&gt;.</p>');
  });

  // The highlighter stopped the build over the language, where the page built before its HTML was shown.
  it('shows a pasted code block in a language the portal does not highlight as plain text', () => {
    expect(read('guides/html/index.html')).to.contain('curl https://api.example.com/v1/items');
  });

  // MDX writes a comment as one of JavaScript's, and the build stopped where this one's text ends such a comment.
  it('builds a Markdown page with a comment in it, and leaves the comment out', () => {
    expect(read('guides/html/index.html')).to.not.contain('A note to the next author');
  });

  // In the browser React throws on the text of a `ref`, and sets no property whose value has `!important`.
  it('leaves a ref and an !important out of a Markdown page, and keeps what they are written on', () => {
    const page = read('guides/html/index.html');

    expect(page).to.contain('<p style="color:green">Pasted with <a href="https://example.com"');
    expect(page).to.not.contain('nofollow');
  });

  // The portal's link would give it the address `#`.
  it('writes an <a> with no href as a <span> with its name, in a Markdown page', () => {
    expect(read('guides/html/index.html')).to.contain('<span id="pasted-anchor"></span>');
  });

  // The highlighter reads the text of a code block alone, and a `<br>` has none.
  it('breaks the lines of a pasted code block at each <br>', () => {
    expect(read('guides/html/index.html')).to.match(
      /<span class="line"><span>first line<\/span><\/span>\s*<span class="line"><span>second line<\/span><\/span>/
    );
  });

  // Given the text, React threw when the page rendered, and the build passed all the same (apimatic-io#2395).
  it('applies a style written as text on a tag of an .mdx page', () => {
    expect(read('authentication/index.html')).to.contain(
      '<div style="margin:8px 0;-webkit-line-clamp:2">Styled as HTML writes it.</div>'
    );
  });

  // The template registers them, so an author's page names them without importing them. Only what
  // the server renders is here: an inactive tab, a closed folder or accordion is drawn in the browser.
  it("renders Fumadocs' components on an author's page", () => {
    const page = read('guides/components/index.html');

    for (const rendered of [
      'Inline contents',
      'Default callout body.',
      'Idea title',
      'Composed callout body.',
      'href="/guides/intro"',
      'Plain card body.',
      'client.ts',
      'python tab body',
      'Composed first',
      'Tab one',
      'First tab body.',
      'Right tab body.',
      'fd-step',
      'Accordion title',
      'Multiple two',
      'file-name.ts',
      'closed-folder',
      'typeTableField',
      'deprecatedField',
      'A guide from the fixture.'
    ]) {
      expect(page, `no ${rendered} on the page`).to.contain(rendered);
    }
  });

  it('keeps an attribute that holds JSX in the Markdown copy of the page', () => {
    expect(read('guides/components.md')).to.contain('title={<>JSX <em>title</em></>}');
  });

  it('shows a snippet on the page that includes it, and gives it no page of its own', () => {
    const text = 'Snippet about the API key.';

    expect(read('guides/components/index.html')).to.contain(text);
    expect(read('guides/components.md')).to.contain(text);
    expect(read('llms-full.txt').split(text)).to.have.lengthOf(2);
    expect(read('api/search.json')).to.contain(text);
    // Its file name is in none of the lists either, nor in the sidebar.
    for (const list of ['llms.txt', 'llms-full.txt', 'sitemap.xml', 'api/search.json']) {
      expect(read(list), list).to.not.match(/api-key-note|draft-note/i);
    }
    expect(sidebarOf(portal.output())).to.not.match(/snippets|api-key-note|draft-note/i);
    expect(pages().filter((page) => /api-key-note|draft-note/.test(page))).to.deep.equal([]);
  });

  it('shows the HTML of a .md snippet on the .mdx page that includes it', () => {
    const page = read('guides/components/index.html');

    expect(page).to.contain('<details data-track="faq_opened">');
    expect(page).to.contain('Its <strong>Markdown</strong> is read too.');
  });

  it('links an external card as written, at the root of its host', () => {
    expect(cardLink(read('guides/components/index.html'), 'Agent-Friendly Docs')).to.equal('/llms.txt');
  });

  // Emphasis reaches these files through a Markdown serializer that has broken on it twice: once
  // mangling the markers, once looping over one until the stack ran out. It has to read as written.
  it("keeps the emphasis in a language's SDK docs, in its twin and in llms-full.txt", () => {
    const written = 'Use **identical method names**, **(identical)** and *`code`* here.';

    expect(read('sdks/typescript.md')).to.contain(written);
    expect(read('llms-full.txt')).to.contain(written);
    expect(read('sdks/typescript/index.html')).to.contain('<strong>identical method names</strong>');
  });

  it("offers each language's SDK from its card, its page and the site", () => {
    const index = read('sdks/index.html');

    expect(index).to.contain('href="/sdks/typescript"');
    expect(index).to.contain('href="/__downloads/sdk/typescript.zip"');
    expect(read('sdks/typescript/index.html')).to.contain('href="/__downloads/sdk/typescript.zip"');
    expect(read('__downloads/sdk/typescript.zip')).to.equal('PK typescript');
  });

  // Read from the page's twin rather than its HTML, whose head may carry the spec's first
  // paragraph as the site's description.
  it("shows the SDK cards under the title, and nothing of the spec's description", () => {
    const twin = read('sdks.md');

    expect(twin).to.contain('- [TypeScript](/sdks/typescript): [Download SDK](/__downloads/sdk/typescript.zip)');
    expect(twin).to.not.contain('<Sdk');
    expect(twin).to.not.contain('Simple calculator API hosted on APIMATIC');
  });

  // What "View as Markdown" and the AI page actions hand over; llms-full.txt names each operation only.
  it("gives an operation's twin the part of the specification its page renders", () => {
    const twin = read('api/apimatic-calculator/simple-calculator/Calculate.md');
    const full = read('llms-full.txt');

    expect(twin).to.contain('`GET /{operation}`');
    expect(twin).to.match(/```yaml\nopenapi: 3/);
    expect(twin).to.contain(CALCULATE_SAMPLE);
    expect(full).to.contain('`GET /{operation}`');
    expect(full).to.not.contain('```yaml');
  });

  it('lists each language in the SDKs tab of the sidebar', () => {
    const tree = sidebarOf(portal.output());

    expect(tree.indexOf('"SDKs"')).to.not.equal(-1);
    expect(tree.indexOf('"TypeScript SDK"')).to.be.greaterThan(tree.indexOf('"SDKs"'));
  });

  it('writes no context plugin page for a project without a plugin block', () => {
    expect(exists('context-plugin/index.html')).to.be.false;
    expect(read('index.html')).to.not.contain('>Context Plugin</span>');
  });

  // The browser imports `portal.identity.json` whole, which is safe only because nothing in
  // it, and nothing else the CLI writes, addresses the build machine.
  it('ships what the browser is told, and nothing from the build-only config', () => {
    const scripts = scriptsOf(portal.output());

    expect(scripts.some((script) => script.text.includes('pageActions'))).to.be.true;
    expect(
      scripts.filter((script) => /contentDir|staticDir/.test(script.text)).map((script) => script.name)
    ).to.deep.equal([]);
  });

  it('bundles Geist and loads the neutral theme', () => {
    const css = stylesheetOf(portal.output());

    expect(read('index.html')).not.to.contain('fonts.googleapis.com');
    // Fumadocs' type tables and playground output use the `font-mono` class, which reads `--font-mono`.
    expect(css).to.contain('--font-sans:"Geist Variable"');
    expect(css).to.contain('--font-mono:"Geist Mono Variable"');
    expect(css).to.contain('--default-font-family:var(--font-sans)');
    expect(css).to.contain('--default-mono-font-family:var(--font-mono)');
    expect(css).to.match(/url\(\/assets\/geist-latin-wght-normal-[\w-]+\.woff2\)/);
    expect(css).to.match(/url\(\/assets\/geist-mono-latin-wght-normal-[\w-]+\.woff2\)/);
    // The theme's light primary, which nothing in the fixture overrides.
    expect(css).to.match(/--color-fd-primary:#171717/);
  });

  // Tailwind reads the template and the copy of the pages, and nothing else. A scan that missed the
  // template stacked the SDK cards; one that took in node_modules grew this from 93 KB to 134 KB.
  // Fumadocs UI 16.20 and fumadocs-openapi 12.6.14 brought it to 127 KB with their own components, and
  // such a scan to 169 KB.
  it('builds the stylesheet from the template and the pages alone', () => {
    const css = stylesheetOf(portal.output());

    expect(read('sdks/index.html')).to.contain('@2xl:grid-cols-2');
    expect(css).to.contain('.\\@2xl\\:grid-cols-2');
    expect(read('authentication/index.html')).to.contain('class="tracking-[0.3125em]"');
    expect(css).to.contain('.tracking-\\[0\\.3125em\\]');
    expect(css.length).to.be.below(144 * 1024);
  });

  // The counterpart of the branded portal's forced mode: the same label, present here.
  it('offers the colour-mode switch when both modes are allowed', () => {
    expect(read('index.html')).to.contain('aria-label="Toggle Theme"');
  });
});

/**
 * No `languages` block, so the server is never asked; its `nav.json` still names the SDKs, as scaffolds do. Its logo
 * and favicon are addresses, which the build never fetches. It sets a vendor and turns the feedback question off.
 */
(enabled ? describe : describe.skip)('portal build, without SDKs (end to end)', function () {
  this.timeout(10 * 60 * 1000);

  const portal = portalBuilt(
    'without-sdks',
    {},
    {
      brand: {
        logo: 'https://cdn.e2e.test/logo.svg',
        favicon: 'https://cdn.e2e.test/favicon.ico?v=3',
        whiteLabel: true
      },
      insights: { analytics: { googleTagManager: { containerId: 'GTM-E2ETEST' } }, feedback: false }
    }
  );
  const { read, exists } = portal;
  const OPERATION = 'api/apimatic-calculator/simple-calculator/Calculate/index.html';

  it('asks no feedback question on any page, though a vendor is set, when the config turns it off', () => {
    expect(pagesOf(portal.output())).to.include(path.normalize(OPERATION));
    expect(scriptsOf(portal.output()).some(({ text }) => text.includes('GTM-E2ETEST'))).to.be.true;
    expect(pagesAsking(portal.output())).to.deep.equal([]);
  });

  it('white-labels every page: none shows the APIMatic logo', () => {
    const pages = pagesOf(portal.output());

    expect(pages).to.include(path.normalize(OPERATION));
    expect(pages.filter((page) => apimaticLinks(parse(read(page))).length > 0)).to.deep.equal([]);
  });

  // One address for both modes; the favicon is typed by its address's path, past the query.
  it('names the logo and the favicon by their addresses, as written', () => {
    const page = read('index.html');

    expect(page).to.match(/<img src="https:\/\/cdn\.e2e\.test\/logo\.svg"/);
    expect(page).to.match(/<link rel="icon" href="https:\/\/cdn\.e2e\.test\/favicon\.ico\?v=3" type="image\/x-icon"/);
  });

  // `portal serve` marks a logo that didn't load. The marker is behind `import.meta.env.DEV`, which a build drops.
  it("holds none of the preview's marker for a logo that didn't load", () => {
    const files = fs
      .readdirSync(portal.output().toString(), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile());

    expect(files).to.not.be.empty;
    for (const entry of files) {
      const text = fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
      expect(text, entry.name).to.not.contain('Logo didn');
      expect(text, entry.name).to.not.contain(' did not load.');
    }
  });

  it('writes the API reference and no SDK page', () => {
    expect(exists(OPERATION)).to.be.true;
    expect(exists('sdks/index.html')).to.be.false;
    expect(exists('sdks.md')).to.be.false;
  });

  it('offers the cURL sample on an operation page, and no SDK sample', () => {
    const page = read(OPERATION);

    expect(page).to.match(/<figure(?:(?!<\/figure>)[\s\S])*>curl<[\s\S]*?> -X<[\s\S]*?> GET</);
    expect(page).to.not.contain('x-apimatic-codeSamples');
  });

  it('has no SDKs tab, though nav.json names the token', () => {
    const home = read('index.html');

    expectTabsInOrder(home, [
      ['/', 'Overview'],
      ['/api/apimatic-calculator/simple-calculator/Calculate', 'API Reference']
    ]);
    expect(tabPositions(home, [['/sdks', 'SDKs']])).to.deep.equal([-1]);
  });

  it('ships no downloads', () => {
    expect(exists('__downloads')).to.be.false;
  });
});

/**
 * A second portal, so one more build covers the brand and navigation settings the default
 * fixture leaves at their defaults: a logo per mode, a favicon, a primary colour, a forced
 * colour mode, links in the bar, and a header and a footer file. Its specification has a
 * deprecated operation, an internal one and one whose body is an image, and it has no content
 * directory, so it also covers the fallback home page and a portal with no `nav.json`, which
 * has Home alone. Its `plugin` block covers the context plugin page, and its TypeScript release
 * the card of a published SDK.
 */
(enabled ? describe : describe.skip)('portal build, branded (end to end)', function () {
  this.timeout(10 * 60 * 1000);

  const portal = portalBuilt('branded', { plugin: true });
  const { read, exists } = portal;

  // The other half of the default build's check: a build that sets no consent mode must not pass it.
  it('does not tell the browser to start the Google tags as denied when the config sets no consent mode', () => {
    expect(startsGoogleTagsDenied(portal.output())).to.be.false;
    expect(scriptsOf(portal.output()).some(({ text }) => text.includes('googleConsentMode:null'))).to.be.true;
  });

  // An answer is reported to Google Tag Manager and Google Analytics, and this portal sets neither.
  it('asks no feedback question on any page of a portal that sets no vendor', () => {
    expect(pagesOf(portal.output())).to.have.length.greaterThan(3);
    expect(pagesAsking(portal.output())).to.deep.equal([]);
  });

  // The minifier may merge the two modes' rules when they match, as they do for a primary
  // written once, so the selectors and their place are checked rather than one spelling.
  it("lays the primary over the theme in both modes, after the theme's own rules", () => {
    const css = stylesheetOf(portal.output());
    // The theme's own dark background, which nothing the CLI writes sets.
    const themeDark = css.search(/\.dark\{--color-fd-background:/);
    const overrides = [...css.matchAll(/([^{}]+)\{--color-fd-primary:#1d4ed8;--color-fd-primary-foreground:#fafafa/g)];
    const selectors = overrides.flatMap((rule) => rule[1].split(',').map((selector) => selector.trim()));

    expect(themeDark).to.not.equal(-1);
    expect(selectors).to.include.members([':root:not(.dark)', '.dark']);
    expect(overrides.every((rule) => (rule.index ?? -1) > themeDark)).to.be.true;
  });

  it('shows the logo for each mode, and the favicon with its type', () => {
    const page = read('index.html');

    expect(page).to.match(/<img src="\/logo-light\.svg"[^>]*class="[^"]*dark:hidden/);
    expect(page).to.match(/<img src="\/logo-dark\.svg"[^>]*class="[^"]*hidden[^"]*dark:block/);
    expect(page).to.match(/<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml"/);
    expect(exists('logo-dark.svg')).to.be.true;
  });

  // The DOM itself, after hydration, is checked by hand in a browser; the page as served
  // carries the forced mode for next-themes' inline script and no switch to leave it.
  it('fixes the colour mode to dark and offers no way out of it', () => {
    const page = read('index.html');

    expect(page).to.contain('"class","theme","dark","dark"');
    expect(page).to.not.contain('aria-label="Toggle Theme"');
  });

  it('builds a home page without an index page, with the header link and a tab of its own', () => {
    const page = read('index.html');
    const tree = sidebarOf(portal.output());

    expect(page).to.contain('href="https://status.example.com"');
    expect(tree).to.contain('/tab/home');
    expect(tree).to.contain('/page/home');
  });

  // The default portal's card is an unpublished one's, with the download in the command's place.
  it("leads a published SDK's card with its install command, and links its package and source", () => {
    const index = read('sdks/index.html');

    expect(index).to.contain('title="npm install @branded/pets">npm install @branded/pets<');
    expect(index).to.contain('href="https://www.npmjs.com/package/@branded/pets"');
    expect(index).to.contain('href="https://github.com/branded/pets-ts"');
    expect(read('sdks.md')).to.contain(
      '- [TypeScript](/sdks/typescript): `npm install @branded/pets` · [Download SDK](/__downloads/sdk/typescript.zip) · ' +
        '[View source](https://github.com/branded/pets-ts) · [View on npm](https://www.npmjs.com/package/@branded/pets)'
    );
  });

  it('writes the context plugin page, and its Markdown twin, for the plugin block', () => {
    const twin = read('context-plugin.md');

    expect(exists('context-plugin/index.html')).to.be.true;
    expect(twin).to.contain('```bash\nnpx context-plugins install "/__downloads/plugin.zip"\n```');
    expect(twin).to.contain('- TypeScript');
    expect(twin).to.contain('- Claude Code');
    expect(twin).to.not.contain('<Plugin');
  });

  // The fixture names no address, so the prerendered page has only the path; the browser adds
  // the origin it loaded the page from.
  it('installs the bundled plugin from where the site serves it', () => {
    expect(read('context-plugin/index.html')).to.match(
      /npx context-plugins install (&quot;|")\/__downloads\/plugin\.zip(&quot;|")/
    );
    expect(read('context-plugin/index.html')).to.match(/<figcaption[^>]*>Terminal<\/figcaption>/);
    expect(read('__downloads/plugin.zip')).to.equal('PK plugin');
  });

  // No nav.json, so no `tabs`, so no tab: every section is a folder in Home, and the header
  // renders no tab bar over a single choice. Home is not looked for: the fallback home page's
  // own sidebar link is `/` and reads Home too, so it would match whether or not a tab bar is there.
  it('renders no tab bar when no nav.json names a tab, every section being in Home', () => {
    expect(
      tabPositions(read('index.html'), [
        ['/sdks', 'SDKs'],
        ['/context-plugin', 'Context Plugin'],
        ['/api/[^"]+', 'API Reference']
      ])
    ).to.deep.equal([-1, -1, -1]);
    expect(exists('sdks/index.html')).to.be.true;
    expect(exists('context-plugin/index.html')).to.be.true;
  });

  it('documents the deprecated operation and leaves the internal one out, pages and sidebar alike', () => {
    expect(exists('api/pets/pets/listPets/index.html')).to.be.true;
    expect(exists('api/pets/pets/createPet/index.html')).to.be.true;
    expect(exists('api/pets/pets/auditPets/index.html')).to.be.false;

    const everything = fs
      .readdirSync(path.join(portal.output().toString(), '__tsr/staticServerFnCache'))
      .map((name) => fs.readFileSync(path.join(portal.output().toString(), '__tsr/staticServerFnCache', name), 'utf8'))
      .join('\n');
    expect(everything).to.contain('List pets');
    expect(everything).to.contain('Create a pet');
    expect(everything).to.not.contain('Audit the pets');
  });

  // The page as served, before any script runs.
  it('puts the skip link first, then the header file, the page, and the footer file', () => {
    const page = read('index.html');
    const order = ['>Skip to content</a>', '<div id="portalHeader">', 'id="nd-page"', '<div id="portalFooter">'].map(
      (marker) => page.indexOf(marker)
    );

    expect(
      order.every((at) => at !== -1),
      JSON.stringify(order)
    ).to.be.true;
    expect(order).to.deep.equal([...order].sort((left, right) => left - right));
  });

  // The wrapper is prerendered light; the script after it gives it the page's mode, dark here, before the first paint.
  it("holds each file in a shadow root, after the portal's starting styles, in the mode wrapper its script sets", () => {
    const page = read('index.html');
    const parts: [id: 'portalHeader' | 'portalFooter', content: string][] = [
      ['portalHeader', '<nav class="band" aria-label="Branded Pets">'],
      ['portalFooter', '<footer>Branded Pets, 2026.']
    ];

    for (const [id, content] of parts) {
      const root = shadowRootOf(page, id);
      expect(root, id).to.match(
        /^<style>:host \{ all: initial;[^<]*<\/style><div class="light" data-theme="light" style="display: contents">[\s\S]*<\/div><script data-portal-mode>[^<]*<\/script>$/
      );
      expect(root, id).to.contain(content);
    }
  });

  it('leaves both files and the skip link off the sign-in callback page', () => {
    const page = read('oauth/callback/index.html');

    expect(page).to.not.contain('portalHeader');
    expect(page).to.not.contain('portalFooter');
    expect(page).to.not.contain('Skip to content');
  });

  // The fixture's header holds a font's `<link>` and an `@font-face`, as pasted from a site, and a `:host` rule.
  it("leaves out the header's <link>, moves its @font-face to the stylesheet, and shows its rules as written", () => {
    const header = shadowRootOf(read('index.html'), 'portalHeader');

    expect(header).to.not.contain('<link');
    expect(read('index.html')).to.not.contain('fonts.example.com/css');
    expect(header).to.match(/:host \{\s*--branded-band: #1e3a8a;/);
    expect(header).to.not.contain('@font-face');
    // Outside the shadow root, where Chromium and Firefox load it.
    expect(stylesheetOf(portal.output())).to.match(
      /@font-face\{font-family:["']?Branded Sans["']?;src:url\(["']?https:\/\/fonts\.example\.com\/branded-sans\.woff2/
    );
  });

  // The fixture's footer links a stylesheet from `static/`, which the page never asks for.
  it('shows the CSS of the stylesheet the footer links from static/ in the place of its <link>', () => {
    const footer = shadowRootOf(read('index.html'), 'portalFooter');

    expect(footer).to.not.contain('<link');
    expect(footer).to.match(
      /<style>footer a \{\s*color: var\(--portal-primary\);\s*\}\s*<\/style>\s*<style>\s*footer \{/
    );
  });

  // In the page's stylesheet, where a `:host` rule of the customer's does not undo it.
  it('cuts a header or footer wider than the screen at its edge', () => {
    expect(stylesheetOf(portal.output())).to.match(/#portalHeader,#portalFooter\{[^}]*overflow-x:clip/);
  });
});

/**
 * A third portal, whose root `nav.json` places the API reference and both generated sections
 * in Home with `pages`, and names no tab. Home is then the only tab, so the header shows no tab
 * bar, and each section is a folder in Home's sidebar served where it always is. Built from the
 * default fixture's specification with a `plugin` block, so every section the CLI generates is
 * placed. It is the one build made with `--no-analytics`, from a config that sets both vendors
 * and words a feedback question.
 */
(enabled ? describe : describe.skip)('portal build, every section in Home (end to end)', function () {
  this.timeout(10 * 60 * 1000);

  const portal = portalBuilt(
    'sections-in-home',
    { plugin: true },
    {
      insights: {
        analytics: {
          googleTagManager: { containerId: 'GTM-E2ETEST' },
          googleAnalytics: { measurementId: 'G-E2ETEST' }
        },
        feedback: { question: 'Did this page help?' }
      }
    },
    { analytics: false }
  );
  const { read, exists } = portal;

  it('tells the browser neither vendor ID and asks no feedback question in a build made with --no-analytics', () => {
    const scripts = scriptsOf(portal.output());

    expect(pagesOf(portal.output())).to.have.length.greaterThan(3);
    expect(pagesAsking(portal.output())).to.deep.equal([]);
    for (const told of ['GTM-E2ETEST', 'G-E2ETEST', 'Did this page help?']) {
      expect(
        scripts.filter(({ text }) => text.includes(told)).map(({ name }) => name),
        told
      ).to.deep.equal([]);
    }
  });

  interface TreeNode {
    $id?: string;
    name?: unknown;
    children?: TreeNode[];
  }

  const names = (nodes: TreeNode[]) => nodes.map((node) => (typeof node.name === 'string' ? node.name : '?'));

  // The sections keep the CLI's order among the user's pages, and the reference keeps its title.
  it('lists the API reference and each generated section in Home’s sidebar, where pages names them', () => {
    const roots = (JSON.parse(sidebarOf(portal.output())) as { children: TreeNode[] }).children;
    const home = roots[0];

    expect(roots.map((node) => node.$id)).to.deep.equal(['/tab/home']);
    expect(names(home.children ?? [])).to.deep.equal([
      'Welcome',
      'API Reference',
      'Developer Guides',
      'SDKs',
      'Authentication',
      'Context Plugin'
    ]);
    // The single specification is lifted away inside Home as it is in a tab of its own.
    const reference = home.children?.find((node) => node.name === 'API Reference');
    expect(names(reference?.children ?? [])).to.deep.equal(['Simple Calculator']);
  });

  it('serves each section where it always is, whatever the sidebar says', () => {
    expect(exists('api/apimatic-calculator/simple-calculator/Calculate/index.html')).to.be.true;
    expect(exists('sdks/index.html')).to.be.true;
    expect(exists('sdks/typescript/index.html')).to.be.true;
    expect(exists('context-plugin/index.html')).to.be.true;
  });

  // A switcher with one choice switches nothing, so the header carries none; the other builds
  // prove the same markup is there whenever there is more than one tab.
  it('renders no tab bar over Home alone', () => {
    const page = read('index.html');

    expect(page).to.contain('Every section sits in Home.');
    expect(
      tabPositions(page, [
        ['/', 'Home'],
        ['/sdks', 'SDKs'],
        ['/context-plugin', 'Context Plugin'],
        ['/api/[^"]+', 'API Reference']
      ])
    ).to.deep.equal([-1, -1, -1, -1]);
  });
});

/**
 * A portal whose address carries a path, `/api`, that its API reference's own pages start with:
 * the case where a page could be taken for one already under the path and written without it.
 */
(enabled ? describe : describe.skip)('portal build, under a path (end to end)', function () {
  this.timeout(10 * 60 * 1000);

  let built: BuiltPortal | undefined;
  let output: DirectoryPath;

  before(async () => {
    built = await buildFixture('subpath', { plugin: true });
    ({ output } = built);
  });

  after(() => removeBuilt(built));

  const read = (relative: string) => fs.readFileSync(path.join(output.toString(), relative), 'utf8');
  const exists = (relative: string) => fs.existsSync(path.join(output.toString(), relative));

  // The host serves the output's root at the path, so the path itself is no folder in it.
  it('writes each page once, laid out as it would be at the root', () => {
    for (const page of [
      'index.html',
      'index.md',
      'authentication/index.html',
      'api/search.json',
      'api/apimatic-calculator/simple-calculator/Calculate/index.html'
    ]) {
      expect(exists(page), page).to.be.true;
    }
    expect(exists('api/api')).to.be.false;
    expect(exists('api/authentication')).to.be.false;
  });

  it('points the page at its scripts, styles and the other pages under the path', () => {
    const page = read('index.html');
    const assets = [...page.matchAll(/\s(?:src|href)="([^"]*\/assets\/[^"]*)"/g)].map((match) => match[1]);

    expect(assets).to.not.be.empty;
    expect(assets.filter((asset) => !asset.startsWith('/api/assets/'))).to.deep.equal([]);
    expect(page).to.contain('href="/api/authentication"');
    expect(page).to.contain('href="/api/api/apimatic-calculator/');
    expect(page).to.not.contain('href="/authentication"');
  });

  // Everything the page itself names on this host, the logo and favicon among them.
  it('names nothing on its host outside the path', () => {
    for (const page of [
      'index.html',
      'authentication/index.html',
      'figures/index.html',
      'api/apimatic-calculator/simple-calculator/Calculate/index.html',
      'sdks/index.html',
      'sdks/typescript/index.html',
      'context-plugin/index.html',
      'oauth/callback/index.html'
    ]) {
      const addresses = [...read(page).matchAll(/\s(?:src|href)="(\/[^"]*)"/g)].map((match) => match[1]);

      expect(addresses, page).to.not.be.empty;
      expect(
        addresses.filter((address) => !address.startsWith('/api/')),
        page
      ).to.deep.equal([]);
    }
    expect(read('index.html')).to.match(/<img src="\/api\/images\/logo\.png"/);
    expect(read('index.html')).to.match(/<link rel="icon" href="\/api\/images\/logo\.png"/);
    expect(read('sdks/index.html')).to.contain('href="/api/__downloads/sdk/typescript.zip"');
  });

  // The fixture's dark logo is at an address, which the build never fetches and the path must not go in front of.
  it("leaves a logo's address as written, beside the logo file under the path", () => {
    const page = read('index.html');

    expect(page).to.match(
      /<img src="https:\/\/cdn\.example\.com\/logo-dark\.svg"[^>]*class="[^"]*hidden[^"]*dark:block/
    );
    expect(page).to.match(/<img src="\/api\/images\/logo\.png"[^>]*class="[^"]*dark:hidden/);
    expect(page).to.not.contain('/api/https:');
  });

  // Fumadocs renders an external card as a plain link, outside the router that gives the others the path.
  // `/api/search.json` starts like the path, and still goes under it.
  it('links an external card under the path, as the router links the others', () => {
    const page = read('figures/index.html');

    expect([cardLink(page, 'Agent-Friendly Docs'), cardLink(page, 'Search index')]).to.deep.equal([
      '/api/llms.txt',
      '/api/api/search.json'
    ]);
  });

  // An HTML link is the portal's own link, as a Markdown one is, so the router gives it the path.
  it('links an HTML link in a Markdown page under the path', () => {
    expect(read('authentication/index.html')).to.contain('<a href="/api/figures">figures</a>');
  });

  // Its file is not bundled as a Markdown image's is: the host serves it from the static directory, under the path.
  it("reads an HTML image's address from the site's root under the path, in a Markdown page", () => {
    expect(read('authentication/index.html')).to.contain('src="/api/images/diagram.png"');
  });

  // Bundled, so it carries the base; a linked `/images/diagram.png` would be fetched from the host's
  // root. The image is over Vite's 4 KiB inline limit, or it would be a data: URI and prove nothing.
  it('bundles a Markdown image, under the path', () => {
    expect(read('index.html')).to.match(/<img[^>]* src="\/api\/assets\/diagram[^"]*\.png"/);
  });

  // Fumadocs' `remarkImage` bundles inline images alone; the template writes this one inline first.
  it('bundles a reference-style image too', () => {
    expect(read('authentication/index.html')).to.match(/<img[^>]* src="\/api\/assets\/diagram[^"]*\.png"/);
  });

  // `remarkImage` bundles Markdown images alone; the template bundles these (remark-jsx-images.ts).
  it('bundles an <img> in an .mdx page, from the static directory or beside its page', () => {
    const page = read('figures/index.html');

    expect(page).to.match(/<img[^>]* src="\/api\/assets\/diagram[^"]*\.png"[^>]* width="320"/);
    expect(page).to.match(/<img[^>]* src="\/api\/assets\/flow[^"]*\.png"/);
  });

  // The page's folder holds a `flow.png` of its own, which Fumadocs would show in the place of the snippets'.
  it("bundles an included file's images from that file's own folder, and by its own labels", () => {
    const page = read('figures/index.html');
    const shown = (alt: string) => {
      const tag = page.match(/<img[^>]*>/g)?.find((each) => each.includes(`alt="${alt}"`));
      const asset = /src="\/api\/(assets\/[^"]+)"/.exec(tag ?? '')?.[1];
      expect(asset, alt).to.not.be.undefined;
      return fs.readFileSync(path.join(output.toString(), asset!));
    };
    const source = (relative: string) => fs.readFileSync(path.join(built!.source.toString(), relative));

    for (const alt of ['inline', 'as a tag', 'by reference', 'nested', 'a section']) {
      expect(shown(`Snippet, ${alt}`).equals(source('content/_snippets/flow.png')), alt).to.be.true;
    }
    expect(shown('Snippet beside the page').equals(source('content/flow.png')), 'beside the page').to.be.true;
    expect(shown('Label of the page').equals(source('static/images/diagram.png')), 'the label').to.be.true;
  });

  // An image our step writes inline after the include lands on the page's earlier text, at the place it has in its own file.
  it("keeps the page's text in the Markdown twin when a snippet holds a reference-style image", () => {
    const twin = read('figures.md').replaceAll('\r\n', '\n');

    expect(twin).to.contain(
      ' alt="How a calculation flows, at a set width" />\n\nThe steps, from beside this page: <img src="./flow.png"'
    );
    expect(twin).to.contain('\n\nText before the snippets.\n\n![Snippet, inline](');
    expect(twin).to.contain('\n\n![Snippet, by reference](').and.contain('\n\n![Snippet, a section](');
    expect(twin).to.contain('\n\nText after the snippets.\n\n');
  });

  // Fumadocs swapped a bundled image for its import's name, `<img src="__img0" />` (fuma-nama/fumadocs#3662).
  it('keeps the images as written in the Markdown twins and llms-full.txt', () => {
    const full = read('llms-full.txt');

    expect(read('index.md')).to.contain('![How a calculation flows](/images/diagram.png)');
    expect(read('authentication.md')).to.contain('![The flow, by reference][flow]');
    expect(read('authentication.md')).to.contain('[flow]: /images/diagram.png');
    expect(read('figures.md')).to.contain('<img src="/images/diagram.png" width="320"');
    expect(read('figures.md')).to.contain('<img src="./flow.png" alt="The steps" />');
    expect(full).to.contain('![How a calculation flows](/images/diagram.png)');
    expect(full).to.not.contain('__img');
    expect(full).to.not.contain('__jsxImg');
  });

  // Fumadocs' own renderer fails the whole page over an image in a description; `ApiMarkdown` stands in for it.
  it('renders an image and a code block in a description, the image under the path', () => {
    const page = read('api/apimatic-calculator/simple-calculator/Calculate/index.html');

    expect(page).to.match(/<img[^>]* src="\/api\/images\/diagram\.png"/);
    // Highlighted, so the text is spread over spans: read as text, the block is what the description wrote.
    const codeBlocks = (page.match(/<pre[^>]*><code>[\s\S]*?<\/code><\/pre>/g) ?? []).map((block) =>
      block.replace(/<[^>]+>/g, '')
    );
    expect(codeBlocks).to.include('{ &quot;calculated&quot;: 9 }');
  });

  // The dialog would load a result's image from the host's root, as Fumadocs prefixes none.
  it("searches a description's text without its image", () => {
    const index = read('api/search.json');

    expect(index).to.contain('Calculates the expression using the specified operation.');
    expect(index).to.not.contain('diagram.png');
  });

  // The pages' own links: a description after one is the author's Markdown, which keeps its spelling.
  it('links the pages under the path in llms.txt and llms-full.txt', () => {
    const links = [...read('llms.txt').matchAll(/^\s*- \[[^\]]*\]\(([^)]*)\)/gm)].map((match) => match[1]);

    expect(links).to.include.members(['/api/authentication']);
    expect(links.some((link) => link.startsWith('/api/api/apimatic-calculator/'))).to.be.true;
    expect(links.filter((link) => !link.startsWith('/api/'))).to.deep.equal([]);
    expect(read('llms-full.txt')).to.contain('# Authentication (/api/authentication)');
  });

  it('writes no robots file, which crawlers read only at the root of a host', () => {
    expect(exists('robots.txt')).to.be.false;
    expect(exists('sitemap.xml')).to.be.true;
  });

  it('writes the path into the links and install command the Markdown twins carry', () => {
    const sdks = read('sdks.md');

    expect(sdks).to.contain('[TypeScript](/api/sdks/typescript)');
    expect(sdks).to.contain('[Download SDK](/api/__downloads/sdk/typescript.zip)');
    expect(read('context-plugin.md')).to.contain(
      'npx context-plugins install "https://docs.test/api/__downloads/plugin.zip"'
    );
  });

  // The prerender knows the configured address, which carries the path; the browser swaps in its own.
  it('installs the bundled plugin from under the path', () => {
    expect(read('context-plugin/index.html')).to.match(
      /npx context-plugins install (&quot;|")https:\/\/docs\.test\/api\/__downloads\/plugin\.zip(&quot;|")/
    );
  });

  // Without it every page reached by a link is the not-found page: the browser looks for the
  // page's data at the host's root, while the build writes it where the host serves the path.
  it('fetches the pages’ prerendered data from under the path, where the build writes it', () => {
    const scripts = scriptsOf(output);
    const fetchingFrom = (address: RegExp) =>
      scripts.filter((script) => address.test(script.text)).map((script) => script.name);

    expect(fetchingFrom(/[`'"]\/api\/__tsr\/staticServerFnCache\//)).to.not.be.empty;
    expect(fetchingFrom(/[`'"]\/__tsr\/staticServerFnCache\//)).to.deep.equal([]);
    expect(fs.readdirSync(path.join(output.toString(), '__tsr/staticServerFnCache'))).to.not.be.empty;
    expect(exists('api/__tsr')).to.be.false;
  });

  it('gives the path in canonical links, og:url and the sitemap', () => {
    const page = read('index.html');
    const locations = [...read('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]);

    expect(page).to.contain('<link rel="canonical" href="https://docs.test/api/"');
    expect(page).to.contain('<meta property="og:url" content="https://docs.test/api/"');
    expect(locations).to.include('https://docs.test/api/api/apimatic-calculator/simple-calculator/Calculate');
    expect(locations.filter((location) => !location.startsWith('https://docs.test/api/'))).to.deep.equal([]);
  });

  // Written from the root, as on the customer's own site: `/`, `/figures` and `/images/mark.svg`.
  it("puts the header file's links and image under the path", () => {
    const header = shadowRootOf(read('index.html'), 'portalHeader');

    expect(header).to.contain('<a href="/api/"><img src="/api/images/mark.svg"');
    expect(header).to.contain('<a href="/api/figures">Figures</a>');
    expect(exists('images/mark.svg')).to.be.true;
  });
});

/** A TypeScript sample of `call`, as the platform delivers one. */
const sample = (call: string) => ({ Example: `const result = await ${call};` });

const LIST_ORDERS = 'api/orders/orders/listOrders';
const LIST_STOCK = 'api/inventory/stock/listStock';
const ORDERS_STATUS = 'api/orders/health/getOrdersStatus';
const INVENTORY_STATUS = 'api/inventory/health/getInventoryStatus';

/**
 * The layout the platform merges several APIs into one SDK from: a folder to each API, named in
 * `APIMATIC-META.json`. Both APIs declare `GET /status`, and the orders API keeps a schema in a
 * file of its own folder.
 */
(enabled ? describe : describe.skip)('portal build, merged spec folders (end to end)', function () {
  this.timeout(10 * 60 * 1000);

  const portal = portalBuilt('merged', {
    codeSampleCatalogs: new CodeSampleCatalogs([
      CodeSampleCatalog.fromJson(Language.TYPESCRIPT, {
        paths: {
          '/orders': { GET: sample('client.orders.listOrders()') },
          '/stock': { GET: sample('client.stock.listStock()') },
          '/status': { GET: sample('client.health.getOrdersStatus()') }
        }
      }) as CodeSampleCatalog
    ])
  });
  const { read, exists } = portal;

  const STATUS_PAGES = [ORDERS_STATUS, INVENTORY_STATUS];

  it('writes a section per merged folder, named after it, with a page per operation', () => {
    for (const page of [LIST_ORDERS, LIST_STOCK, ...STATUS_PAGES]) {
      expect(exists(`${page}/index.html`), page).to.be.true;
    }
    expect(exists('api/apimatic-meta')).to.be.false;
  });

  it("shows each API's own SDK sample and server on an operation only it declares", () => {
    const orders = read(`${LIST_ORDERS}/index.html`);
    const stock = read(`${LIST_STOCK}/index.html`);

    expect(orders).to.contain('client.orders.listOrders()');
    expect(orders).to.contain('https://orders.store.test');
    expect(orders).to.not.contain('inventory.store.test');
    expect(stock).to.contain('client.stock.listStock()');
    expect(stock).to.contain('https://inventory.store.test');
  });

  // Not filed by spec, the samples hold one per method and path: the inventory page would show the orders API's call.
  it('shows no SDK sample on an operation both APIs declare', () => {
    for (const page of STATUS_PAGES) {
      expect(read(`${page}/index.html`), page).to.not.contain('x-apimatic-codeSamples');
    }
  });

  it('reads a schema kept in another file of the folder', () => {
    expect(read(`${LIST_ORDERS}/index.html`)).to.contain('grandTotalCents');
    expect(read(`${LIST_ORDERS}.md`)).to.contain('grandTotalCents');
  });
});

/**
 * The same folders with the samples filed by spec, as the platform files them for two specs: each
 * under its main file, while `paths` keeps the first call it reached on `GET /status`.
 */
(enabled ? describe : describe.skip)('portal build, samples filed by spec (end to end)', function () {
  this.timeout(10 * 60 * 1000);

  const ordersStatus = 'client.health.getOrdersStatus()';
  const inventoryStatus = 'client.health.getInventoryStatus()';
  const listOrders = { GET: sample('client.orders.listOrders()') };
  const listStock = { GET: sample('client.stock.listStock()') };
  const { read } = portalBuilt('merged', {
    codeSampleCatalogs: new CodeSampleCatalogs([
      CodeSampleCatalog.fromJson(Language.TYPESCRIPT, {
        paths: { '/orders': listOrders, '/stock': listStock, '/status': { GET: sample(ordersStatus) } },
        specs: {
          'orders/openapi.yaml': { paths: { '/orders': listOrders, '/status': { GET: sample(ordersStatus) } } },
          'inventory/openapi.json': { paths: { '/stock': listStock, '/status': { GET: sample(inventoryStatus) } } }
        }
      }) as CodeSampleCatalog
    ])
  });

  it("shows each API's own SDK call on the operation both declare", () => {
    const orders = read(`${ORDERS_STATUS}/index.html`);
    const inventory = read(`${INVENTORY_STATUS}/index.html`);

    expect(orders).to.contain(ordersStatus);
    expect(orders).to.not.contain(inventoryStatus);
    expect(inventory).to.contain(inventoryStatus);
    expect(inventory).to.not.contain(ordersStatus);
  });

  it("shows each API's own SDK call on an operation only it declares", () => {
    expect(read(`${LIST_ORDERS}/index.html`)).to.contain('client.orders.listOrders()');
    expect(read(`${LIST_STOCK}/index.html`)).to.contain('client.stock.listStock()');
  });
});

/**
 * A page that throws while the server renders it, as one naming a component that does not exist does. React
 * writes it without its content and the build passes, so a reader would get an error screen (apimatic-io#2395).
 */
(enabled ? describe : describe.skip)('portal build, of a page that does not render (end to end)', function () {
  this.timeout(10 * 60 * 1000);

  let root: string | undefined;

  after(() => {
    if (root !== undefined) fs.rmSync(root, { recursive: true, force: true });
  });

  // Neither stops the build: a browser renders the second whole, and shows an error in place of the first.
  it('passes, naming each such page and saying what each threw', async () => {
    root = canonical(fs.mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-')));
    const fixture = new DirectoryPath(root).join('src');
    fs.cpSync(path.join(process.cwd(), 'test/resources/portal-inputs/without-sdks/src'), fixture.toString(), {
      recursive: true
    });
    fs.writeFileSync(
      path.join(fixture.toString(), 'content', 'broken.mdx'),
      '---\ntitle: Broken\n---\n\n<Calout>A misspelt component.</Calout>\n'
    );
    fs.writeFileSync(
      path.join(fixture.toString(), 'content', 'host.mdx'),
      '---\ntitle: Host\n---\n\nServed from {window.location.host}.\n'
    );
    const source = (await new PortalSourceContext(fixture).resolve({ analytics: true }))._unsafeUnwrap();
    const project = new DirectoryPath(root).join('build');
    fs.mkdirSync(project.toString(), { recursive: true });
    const prepared = (
      await new PortalProjectService().prepare(project, source, PortalArtifacts.none())
    )._unsafeUnwrap();

    const built = (await new PortalBuildService().build(prepared))._unsafeUnwrap();

    expect(built.unrenderedPages).to.deep.equal(['/broken', '/host']);
    expect(built.renderErrors).to.have.members([
      'Error: Expected component `Calout` to be defined: you likely forgot to import, pass, or provide it.',
      'ReferenceError: window is not defined'
    ]);
  });
});
