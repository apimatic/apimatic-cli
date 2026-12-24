import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import { PortalBuildService } from '../../src/infrastructure/portal-build-service';
import { DirectoryPath } from '../../src/types/file/directoryPath';
import { FileName } from '../../src/types/file/fileName';
import { FilePath } from '../../src/types/file/filePath';

// `build` runs `process.execPath <viteBinary> build` in the project, so a plain script standing in
// for Vite exercises how a failure is reported without a build.
describe('PortalBuildService', () => {
  let root: string;
  let project: DirectoryPath;

  const standIn = (script: string, contentSource: DirectoryPath | null) => {
    fs.writeFileSync(path.join(root, 'fake-vite.js'), script);
    return {
      projectDirectory: project,
      viteBinary: new FilePath(new DirectoryPath(root), new FileName('fake-vite.js')),
      contentSource
    };
  };

  const failingWith = (output: string, contentSource: DirectoryPath | null) =>
    standIn(`console.error(${JSON.stringify(output)}); process.exit(1);`, contentSource);

  /** A build that passes: it writes these pages where Vite writes the site, and prints `output`. */
  const writing = (pages: Record<string, string>, output = '') =>
    standIn(
      `const fs = require('fs');\nconst path = require('path');\n` +
        `for (const [file, html] of Object.entries(${JSON.stringify(pages)})) {\n` +
        `  const target = path.join('dist', 'client', file);\n` +
        `  fs.mkdirSync(path.dirname(target), { recursive: true });\n` +
        `  fs.writeFileSync(target, html);\n}\n` +
        `console.error(${JSON.stringify(output)});`,
      null
    );

  const WHOLE = '<html><body><!--$--><article>Welcome</article><!--/$--></body></html>';
  // As React's server renderer writes a part of a page that threw.
  const UNRENDERED = '<html><body><!--$!--><template></template><!--/$--></body></html>';

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-build-'));
    project = new DirectoryPath(root).join('build');
    fs.mkdirSync(project.toString(), { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  // The build reads the project's copy of the pages, which is gone once the command ends.
  it("names the source's own page where a failed build names its copy, in either spelling", async () => {
    const copy = project.join('content').toString();
    const source = new DirectoryPath(root).join('src', 'content');
    const failure = failingWith(
      `error during build:\n${copy.split(path.sep).join('/')}/index.mdx 5:40: Could not parse expression\nat ${copy}${
        path.sep
      }guide.md`,
      source
    );

    const log = (await new PortalBuildService().build(failure))._unsafeUnwrapErr().log;

    expect(log).to.contain(`${source.toString().split(path.sep).join('/')}/index.mdx 5:40`);
    expect(log).to.contain(`${source.toString()}${path.sep}guide.md`);
    expect(log).to.not.contain(copy);
  });

  it('leaves the log as it was for a source without pages', async () => {
    const failure = failingWith('error during build:\nsomething else', null);

    const log = (await new PortalBuildService().build(failure))._unsafeUnwrapErr().log;

    expect(log).to.contain('something else');
  });

  it('counts the pages a build wrote, and not the shell they are served from', async () => {
    const built = writing({ 'index.html': WHOLE, 'guides/intro/index.html': WHOLE, '_shell.html': WHOLE });

    expect((await new PortalBuildService().build(built))._unsafeUnwrap().pageCount).to.equal(2);
  });

  // The build itself passes, and a reader of such a page gets an error screen in place of the portal.
  it('fails a build that left a page without a part of it, naming each such page by its address', async () => {
    const built = writing(
      { 'index.html': UNRENDERED, 'guides/intro/index.html': UNRENDERED, 'guides/setup/index.html': WHOLE },
      'Error: Expected component `Calout` to be defined'
    );

    const failure = (await new PortalBuildService().build(built))._unsafeUnwrapErr();

    expect(failure.message).to.equal('The portal build could not render / and /guides/intro.');
    expect(failure.log).to.contain('Expected component `Calout` to be defined');
  });

  // The build passes, so its log ends with the pages it wrote: what each page threw is above them, under no heading.
  it('says what the pages threw, each error once, as the build printed it above a stack trace', async () => {
    const thrown = (error: string) => `${error}\n    at MDXContent (file:///build/dist/server/assets/page.js:1:1)`;
    const built = writing(
      { 'index.html': UNRENDERED, 'guides/intro/index.html': UNRENDERED },
      [
        'vite v8 building for production...',
        thrown('Error: Expected component `Calout` to be defined'),
        '[prerender] - /guides/intro',
        thrown('Error: Expected component `Calout` to be defined'),
        thrown('ReferenceError: missing is not defined'),
        '[prerender] - /index'
      ].join('\n')
    );

    const failure = (await new PortalBuildService().build(built))._unsafeUnwrapErr();

    expect(failure.renderErrors).to.deep.equal([
      'Error: Expected component `Calout` to be defined',
      'ReferenceError: missing is not defined'
    ]);
  });

  it('says of no error what the build printed without a stack trace', async () => {
    const built = writing({ 'index.html': UNRENDERED }, '[prerender] - /index\nDone');

    expect((await new PortalBuildService().build(built))._unsafeUnwrapErr().renderErrors).to.deep.equal([]);
  });

  it('names the first five of many such pages, and counts the rest', async () => {
    const broken = ['g', 'f', 'e', 'd', 'c', 'b', 'a'].map((name) => [`${name}/index.html`, UNRENDERED]);
    const built = writing({ 'index.html': WHOLE, ...Object.fromEntries(broken) });

    const failure = (await new PortalBuildService().build(built))._unsafeUnwrapErr();

    expect(failure.message).to.equal('The portal build could not render /a, /b, /c, /d, /e and 2 more.');
  });
});
