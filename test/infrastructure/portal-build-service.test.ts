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
      contentSource,
      staticSource: null as DirectoryPath | null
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

  // Not refused: a page that needs the browser throws on the server, and a browser then renders it whole.
  it('passes a build that left a page without a part of it, naming each such page by its address', async () => {
    const built = writing(
      { 'index.html': UNRENDERED, 'guides/intro/index.html': UNRENDERED, 'guides/setup/index.html': WHOLE },
      'Error: Expected component `Calout` to be defined'
    );

    const result = (await new PortalBuildService().build(built))._unsafeUnwrap();

    expect(result.pageCount).to.equal(3);
    expect(result.unrenderedPages).to.deep.equal(['/', '/guides/intro']);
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

    const result = (await new PortalBuildService().build(built))._unsafeUnwrap();

    expect(result.renderErrors).to.deep.equal([
      'Error: Expected component `Calout` to be defined',
      'ReferenceError: missing is not defined'
    ]);
  });

  it('says of no error what the build printed without a stack trace', async () => {
    const built = writing({ 'index.html': UNRENDERED }, '[prerender] - /index\nDone');

    expect((await new PortalBuildService().build(built))._unsafeUnwrap().renderErrors).to.deep.equal([]);
  });

  it('names such pages in the order of their addresses, whatever order the build wrote them in', async () => {
    const broken = ['g', 'f', 'e', 'd', 'c', 'b', 'a'].map((name) => [`${name}/index.html`, UNRENDERED]);
    const built = writing({ 'index.html': WHOLE, ...Object.fromEntries(broken) });

    const result = (await new PortalBuildService().build(built))._unsafeUnwrap();

    expect(result.unrenderedPages).to.deep.equal(['/a', '/b', '/c', '/d', '/e', '/f', '/g']);
  });

  // The build copies it into the site as it is: a React app exported there holds the same mark.
  it("takes none of the author's own HTML files in static/ for a page that did not render", async () => {
    const staticSource = new DirectoryPath(root).join('src', 'static');
    fs.mkdirSync(path.join(staticSource.toString(), 'app'), { recursive: true });
    fs.writeFileSync(path.join(staticSource.toString(), 'app', 'index.html'), UNRENDERED);
    const built = {
      ...writing({ 'index.html': WHOLE, 'app/index.html': UNRENDERED, 'guides/index.html': UNRENDERED }),
      staticSource
    };

    const result = (await new PortalBuildService().build(built))._unsafeUnwrap();

    expect(result.unrenderedPages).to.deep.equal(['/guides']);
  });

  it('keeps every line of an error whose message has several', async () => {
    const built = writing(
      { 'index.html': UNRENDERED },
      [
        '[prerender] - /guides/intro',
        'Error: First line',
        'Second line',
        '    at MDXContent (file:///build/dist/server/assets/page.js:1:1)',
        '[prerender] - /index',
        'Not under a name',
        '    at render (file:///build/dist/server/assets/page.js:2:1)'
      ].join('\n')
    );

    const result = (await new PortalBuildService().build(built))._unsafeUnwrap();

    expect(result.renderErrors).to.deep.equal(['Error: First line\nSecond line', 'Not under a name']);
  });

  // Such a build may print a stack trace for something that stopped no page.
  it('names no page and no error for a build whose pages all rendered', async () => {
    const built = writing({ 'index.html': WHOLE }, 'Warning: something else\n    at build (file:///build/vite.js:1:1)');

    const result = (await new PortalBuildService().build(built))._unsafeUnwrap();

    expect(result.unrenderedPages).to.deep.equal([]);
    expect(result.renderErrors).to.deep.equal([]);
  });
});
