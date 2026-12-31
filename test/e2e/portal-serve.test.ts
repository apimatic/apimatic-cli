import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import getPort from 'get-port';
import { PortalDevServerService, PortalDevServer } from '../../src/infrastructure/portal-dev-server-service';
import { PortalProjectService } from '../../src/infrastructure/portal-project-service';
import { PortalSourceContext } from '../../src/types/portal-source-context';
import { DirectoryPath } from '../../src/types/file/directoryPath';
import { FilePath } from '../../src/types/file/filePath';
import { CodeSampleCatalogs } from '../../src/types/portal/code-samples';
import { PortalArtifacts } from '../../src/types/portal/portal-artifacts';
import { canonical } from '../../src/infrastructure/tmp-extensions';
import { sleep } from '../../src/infrastructure/timer-extensions';

// Opt-in: a real dev server needs a minute and every runtime dependency.
const enabled = process.env.APIMATIC_E2E === '1';

(enabled ? describe : describe.skip)('portal serve (end to end)', function () {
  this.timeout(10 * 60 * 1000);

  const fixture = new DirectoryPath(process.cwd()).join('test/resources/portal-inputs/default/src');
  const specFile = (source: DirectoryPath) => path.join(source.toString(), 'spec', 'Apimatic-Calculator.json');
  const reference = '/api/apimatic-calculator/simple-calculator/Calculate.md';
  const roots: string[] = [];
  const servers: PortalDevServer[] = [];

  /** A preview of `source`, its project in the temp directory, which on a CI runner is another drive than the checkout. */
  const startPreview = async (source: DirectoryPath) => {
    const root = canonical(fs.mkdtempSync(path.join(os.tmpdir(), 'portal-serve-e2e-')));
    roots.push(root);

    const resolved = (await new PortalSourceContext(source).resolve({ analytics: true }))._unsafeUnwrap();
    const delivered = path.join(root, 'delivered');
    fs.mkdirSync(delivered, { recursive: true });
    fs.writeFileSync(path.join(delivered, 'typescript.zip'), 'PK typescript');
    const artifacts = new PortalArtifacts(
      new CodeSampleCatalogs([]),
      new Map([['typescript', FilePath.create(path.join(delivered, 'typescript.zip'))!]]),
      new Map([['typescript', '## Installation\n\nInstall it.\n']]),
      undefined
    );
    expect(resolved.generatedPages.missingFrom(artifacts), 'the artifacts back every page').to.be.null;

    const project = new DirectoryPath(root).join('build');
    fs.mkdirSync(project.toString(), { recursive: true });
    const prepared = (await new PortalProjectService().prepare(project, resolved, artifacts))._unsafeUnwrap();

    const started = await new PortalDevServerService().start(prepared, await getPort());
    if (started.isErr()) {
      throw new Error(`${started.error.message}\n${started.error.log.split('\n').slice(-20).join('\n')}`);
    }
    servers.push(started.value);
    return { project, server: started.value };
  };

  /**
   * A copy of the fixture as `edit` leaves it, for a test that edits what its preview reads, reached through a link
   * to it, as a user's folder may be and macOS's temp directory is.
   */
  const linkedCopy = (edit: (source: DirectoryPath) => void = () => undefined): DirectoryPath => {
    const root = canonical(fs.mkdtempSync(path.join(os.tmpdir(), 'portal-serve-source-')));
    roots.push(root);
    const copy = path.join(root, 'copy');
    fs.cpSync(fixture.toString(), copy, { recursive: true });
    edit(new DirectoryPath(copy));
    fs.symlinkSync(copy, path.join(root, 'src'), 'junction');
    return new DirectoryPath(root).join('src');
  };

  let checkout: { project: DirectoryPath; server: PortalDevServer };
  let linked: { source: DirectoryPath; project: DirectoryPath; server: PortalDevServer };

  before(async () => {
    checkout = await startPreview(fixture);
    const source = linkedCopy();
    linked = { source, ...(await startPreview(source)) };
  });

  after(async () => {
    for (const server of servers) await server.stop();
    roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
  });

  // Under `vite dev` a page that is not there is answered 200 too, so a Markdown twin is told by its type.
  const servesMarkdown = async (from: PortalDevServer, address: string): Promise<boolean> => {
    const response = await globalThis.fetch(`${from.url.toString()}${address}`);
    await response.arrayBuffer();
    return response.ok && (response.headers.get('content-type') ?? '').startsWith('text/markdown');
  };

  /** What `read` answers once it is `expected`, or last answered, as the preview reloads a save in its own time. */
  const onceItIs = async <T>(expected: T, read: () => Promise<T>): Promise<T> => {
    const deadline = Date.now() + 60 * 1000;
    let answer = await read();
    while (answer !== expected && Date.now() < deadline) {
      await sleep(250);
      answer = await read();
    }
    return answer;
  };

  const servesMarkdownOnceIt = (from: PortalDevServer, address: string, expected: boolean): Promise<boolean> =>
    onceItIs(expected, () => servesMarkdown(from, address));

  /** Undefined where the page that shows the sidebar fails, which is not a sidebar without the title. */
  const sidebarNames = async (from: PortalDevServer, title: string): Promise<boolean | undefined> => {
    const response = await globalThis.fetch(`${from.url.toString()}/guides/intro`);
    const page = await response.text();
    return response.ok ? page.includes(title) : undefined;
  };

  const sidebarNamesOnceIt = (from: PortalDevServer, title: string, expected: boolean): Promise<boolean | undefined> =>
    onceItIs<boolean | undefined>(expected, () => sidebarNames(from, title));

  /** Brings the preview's copy of `content/` in line, as `portal serve` does on each save. */
  const applyContent = async (source: DirectoryPath, project: DirectoryPath) => {
    const context = new PortalSourceContext(source);
    const { specs, generatedPages } = (await context.resolve({ analytics: true }))._unsafeUnwrap();
    const { files } = (await context.resolveContent(specs, generatedPages))._unsafeUnwrap();
    (await new PortalProjectService().applyContent(project, source.join('content'), files))._unsafeUnwrap();
  };

  // A missing file answers 200 too, with the fallback page, so the type says what came back.
  it('serves a dependency file asked for before its importer (apimatic-io#2287)', async () => {
    const installed = fs.realpathSync(
      path.join(checkout.project.toString(), 'node_modules', '@tanstack', 'react-start')
    );
    const entry = path.join(installed, 'dist', 'plugin', 'default-entry', 'client.tsx').split(path.sep).join('/');

    const response = await globalThis.fetch(`${checkout.server.url.toString()}/@fs/${entry}`);

    expect(response.status, await response.clone().text()).to.equal(200);
    expect(response.headers.get('content-type')).to.contain('javascript');
  });

  // The image comes from the static directory by its address, which Vite serves from any drive.
  const sources: [string, () => { source: DirectoryPath; server: PortalDevServer }][] = [
    ['the checkout', () => ({ source: fixture, server: checkout.server })],
    ['a folder reached through a link', () => linked]
  ];

  sources.forEach(([label, preview]) => {
    it(`serves a page's static image at its public address, its module asked for before the page, from ${label}`, async () => {
      const { source, server } = preview();
      const image = fs
        .realpathSync(path.join(source.toString(), 'static', 'images', 'logo.png'))
        .split(path.sep)
        .join('/');

      const module = await globalThis.fetch(`${server.url.toString()}/@fs/${image}?import`);
      const response = await globalThis.fetch(`${server.url.toString()}/images/logo.png`);

      expect(await module.text()).to.contain('export default "/images/logo.png"');
      expect(response.status).to.equal(200);
      expect(response.headers.get('content-type')).to.equal('image/png');
    });
  });

  // Saved half-written, as a page often is, while a reader's search or a page action asks for its contents.
  it('keeps running when a page that does not compile is asked for, and serves it once it does', async () => {
    const page = path.join(checkout.project.toString(), 'content', 'guides', 'components.mdx');
    const written = fs.readFileSync(page, 'utf8');
    const statusOf = async (address: string) =>
      (await globalThis.fetch(`${checkout.server.url.toString()}${address}`)).status;

    fs.writeFileSync(page, '---\ntitle: Components\n---\n\n<Callout>\n\nnever closed\n');
    try {
      expect(await servesMarkdownOnceIt(checkout.server, '/guides/components.md', false)).to.be.false;
      expect(await statusOf('/api/search.json')).to.equal(500);
      // The process ends a moment after it answers.
      await sleep(1000);
      expect(await servesMarkdown(checkout.server, '/index.md')).to.be.true;
    } finally {
      fs.writeFileSync(page, written);
    }

    expect(await servesMarkdownOnceIt(checkout.server, '/guides/components.md', true)).to.be.true;
  });

  // The dev server names a module by its real path, which its allow list has to name too (apimatic-io#2287).
  it('serves a static file by its real path when its folder is reached through a link', async () => {
    const image = fs
      .realpathSync(path.join(linked.source.toString(), 'static', 'images', 'logo.png'))
      .split(path.sep)
      .join('/');

    const response = await globalThis.fetch(`${linked.server.url.toString()}/@fs/${image}`);

    expect(response.status).to.equal(200);
    expect(response.headers.get('content-type')).to.equal('image/png');
  });

  it('shows an edited snippet on the page that includes it', async () => {
    const { source, project, server } = linked;
    const snippet = path.join(source.join('content').toString(), '_snippets', 'api-key-note.mdx');
    const written = fs.readFileSync(snippet, 'utf8');
    const includingPage = async () =>
      await (await globalThis.fetch(`${server.url.toString()}/guides/components.md`)).text();
    expect(await includingPage()).to.contain('Snippet about the API key.');

    const save = async (text: string) => {
      fs.writeFileSync(snippet, text);
      await applyContent(source, project);
    };

    try {
      await save('Edited snippet.\n');

      const deadline = Date.now() + 60 * 1000;
      while (!(await includingPage()).includes('Edited snippet.') && Date.now() < deadline) {
        await sleep(250);
      }
      expect(await includingPage()).to.contain('Edited snippet.');
    } finally {
      await save(written);
    }
  });

  it('shows a page added, renamed or deleted while it runs, serving the rest (apimatic-io#2399)', async () => {
    const { source, project, server } = linked;
    const guides = source.join('content').join('guides').toString();
    const navigation = path.join(guides, 'nav.json');
    const written = fs.readFileSync(navigation, 'utf8');
    const save = async (edit: () => void, pages: string[]) => {
      edit();
      fs.writeFileSync(navigation, JSON.stringify({ ...JSON.parse(written), pages }));
      await applyContent(source, project);
    };
    const added = path.join(guides, 'recipe.md');
    const renamed = path.join(guides, 'cookbook.md');

    try {
      await save(() => fs.writeFileSync(added, '---\ntitle: Batch recipes\n---\n\nText.\n'), ['intro', 'recipe']);
      expect(await servesMarkdownOnceIt(server, '/guides/recipe.md', true), 'the page added').to.be.true;
      expect(await sidebarNamesOnceIt(server, 'Batch recipes', true), 'the sidebar once it is added').to.be.true;

      await save(() => fs.renameSync(added, renamed), ['intro', 'cookbook']);
      expect(await servesMarkdownOnceIt(server, '/guides/cookbook.md', true), 'the page renamed').to.be.true;
      expect(await servesMarkdown(server, '/guides/recipe.md'), 'its old address').to.be.false;
      expect(await servesMarkdown(server, '/authentication.md'), 'another page once it is renamed').to.be.true;

      await save(() => fs.rmSync(renamed), ['intro']);
      expect(await servesMarkdownOnceIt(server, '/guides/cookbook.md', false), 'the page deleted').to.be.false;
      expect(await servesMarkdownOnceIt(server, '/authentication.md', true), 'another page once it is deleted').to.be
        .true;
      expect(await sidebarNamesOnceIt(server, 'Batch recipes', false), 'the sidebar once it is deleted').to.be.false;
    } finally {
      fs.rmSync(added, { force: true });
      fs.rmSync(renamed, { force: true });
      fs.writeFileSync(navigation, written);
      await applyContent(source, project);
    }
  });

  // The copy's old folder has to go first, or on Windows and macOS its pages stay at the old address.
  it('serves the pages of a folder renamed only in its capitals at the new address', async () => {
    const { source, project, server } = linked;
    const content = source.join('content');
    const [before, after] = [content.join('recipes').toString(), content.join('Recipes').toString()];

    try {
      fs.mkdirSync(before);
      fs.writeFileSync(path.join(before, 'batch.md'), '---\ntitle: Batch\n---\n\nText.\n');
      await applyContent(source, project);
      expect(await servesMarkdownOnceIt(server, '/recipes/batch.md', true), 'the folder added').to.be.true;

      fs.renameSync(before, after);
      await applyContent(source, project);
      expect(await servesMarkdownOnceIt(server, '/Recipes/batch.md', true), 'its new address').to.be.true;
      expect(await servesMarkdown(server, '/recipes/batch.md'), 'its old address').to.be.false;
    } finally {
      fs.rmSync(before, { recursive: true, force: true });
      fs.rmSync(after, { recursive: true, force: true });
      await applyContent(source, project);
    }
    expect(await servesMarkdownOnceIt(server, '/Recipes/batch.md', false), 'the folder deleted').to.be.false;
    expect(await servesMarkdownOnceIt(server, '/authentication.md', true), 'another page').to.be.true;
  });

  // After the first, each save only adds or removes a file, since an edit to one the preview has read reloads it anyway.
  it('applies a nav.json added or deleted, and drops a page renamed to start with _', async () => {
    const { source, project, server } = linked;
    const guides = source.join('content').join('guides').toString();
    const navigation = path.join(guides, 'nav.json');
    const written = fs.readFileSync(navigation, 'utf8');
    const manual = path.join(guides, 'manual');
    const manualNavigation = path.join(manual, 'nav.json');

    try {
      fs.mkdirSync(manual);
      fs.writeFileSync(path.join(manual, 'setup.md'), '---\ntitle: Set up\n---\n\nText.\n');
      fs.writeFileSync(path.join(manual, 'usage.md'), '---\ntitle: Usage\n---\n\nText.\n');
      fs.writeFileSync(navigation, JSON.stringify({ ...JSON.parse(written), pages: ['intro', 'manual'] }));
      await applyContent(source, project);
      expect(await servesMarkdownOnceIt(server, '/guides/manual/usage.md', true), 'the folder added').to.be.true;

      fs.writeFileSync(manualNavigation, JSON.stringify({ title: 'Field handbook' }));
      await applyContent(source, project);
      expect(await sidebarNamesOnceIt(server, 'Field handbook', true), 'the title once nav.json is added').to.be.true;

      fs.rmSync(manualNavigation);
      await applyContent(source, project);
      expect(await sidebarNamesOnceIt(server, 'Field handbook', false), 'the title once nav.json is deleted').to.be
        .false;

      fs.renameSync(path.join(manual, 'usage.md'), path.join(manual, '_usage.md'));
      await applyContent(source, project);
      expect(await servesMarkdownOnceIt(server, '/guides/manual/usage.md', false), 'the page renamed').to.be.false;
      expect(await servesMarkdownOnceIt(server, '/guides/manual/setup.md', true), 'the page beside it').to.be.true;
    } finally {
      fs.rmSync(manual, { recursive: true, force: true });
      fs.writeFileSync(navigation, written);
      await applyContent(source, project);
    }
  });

  it('serves a page once the snippet it includes is added', async () => {
    const { source, project, server } = linked;
    const content = source.join('content').toString();
    const [page, snippet] = [path.join(content, 'late.mdx'), path.join(content, '_late.mdx')];

    try {
      // Served first, so that it is the missing snippet it then fails over.
      fs.writeFileSync(page, '---\ntitle: Late\n---\n\nText.\n');
      await applyContent(source, project);
      expect(await servesMarkdownOnceIt(server, '/late.md', true), 'the page added').to.be.true;

      fs.writeFileSync(page, '---\ntitle: Late\n---\n\n<include>./_late.mdx</include>\n');
      await applyContent(source, project);
      expect(await servesMarkdownOnceIt(server, '/late.md', false), 'the snippet missing').to.be.false;

      fs.writeFileSync(snippet, 'Added later.\n');
      await applyContent(source, project);
      expect(await servesMarkdownOnceIt(server, '/late.md', true)).to.be.true;
    } finally {
      fs.rmSync(page, { force: true });
      fs.rmSync(snippet, { force: true });
      await applyContent(source, project);
    }
  });

  it('leaves out the reference of a specification saved half written, serving the rest, until it is fixed', async () => {
    const { source, server } = linked;
    const spec = specFile(source);
    const written = fs.readFileSync(spec, 'utf8');
    expect(await servesMarkdown(server, reference), 'the reference before the save').to.be.true;

    fs.writeFileSync(spec, written.slice(0, written.length / 2));
    try {
      expect(await servesMarkdownOnceIt(server, reference, false), 'the reference while broken').to.be.false;
      expect(await servesMarkdown(server, '/authentication.md'), 'a Markdown page while broken').to.be.true;
      // Vite's watcher drops a second change to a file within 50 ms of the first.
      await sleep(200);
    } finally {
      fs.writeFileSync(spec, written);
    }

    expect(await servesMarkdownOnceIt(server, reference, true), 'the reference once fixed').to.be.true;
  });

  // A `$ref` below an `$id` is resolved against the `$id`, so the check leaves it to the bundler, which fails on it.
  it('starts with a specification the bundler fails on, serving the rest without its reference', async () => {
    const source = linkedCopy((copy) => {
      const document = JSON.parse(fs.readFileSync(specFile(copy), 'utf8'));
      document.components.schemas.Tagged = { $id: 'tagged.json', properties: { tag: { $ref: './tag.yaml' } } };
      fs.writeFileSync(specFile(copy), JSON.stringify(document));
    });
    const { server } = await startPreview(source);

    expect(await servesMarkdown(server, '/authentication.md'), 'a Markdown page').to.be.true;
    expect(await servesMarkdown(server, reference), 'the reference').to.be.false;
  });
});
