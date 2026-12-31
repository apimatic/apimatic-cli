import { EventEmitter } from 'node:events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import { createServer, type ViteDevServer } from 'vite';
import { collectionPagesReload } from '../../portal-template/collection-pages-reload';

// Run against a real dev server in the plan's step 1 spike: without the plugin an added page
// never appeared and a removed one failed every request; with it, each reached the tree.
describe('collectionPagesReload', () => {
  const root = path.resolve('project');
  const sourceModule = path.join(root, 'src', 'lib', 'source.ts');

  /** The watcher's `change` events after the plugin sees `event` for `file`. */
  const changesAfter = (event: string, file: string): unknown[] => {
    const watcher = new EventEmitter();
    const changes: unknown[] = [];
    watcher.on('change', (changed) => changes.push(changed));

    const plugin = collectionPagesReload();
    const configureServer = plugin.configureServer as (server: ViteDevServer) => void;
    configureServer({ config: { root }, watcher } as unknown as ViteDevServer);

    watcher.emit(event, file);
    return changes;
  };

  it('treats a page added or removed under generated/ as an edit to the module declaring the collections', () => {
    for (const event of ['add', 'unlink']) {
      expect(changesAfter(event, path.join(root, 'generated', 'sdks', 'go.mdx')), event).to.deep.equal([sourceModule]);
    }
  });

  // Renamed, a page is one removed and one added (apimatic-io#2399).
  it('does the same for the user’s pages under content/, their snippets, and the nav.json beside them', () => {
    for (const event of ['add', 'unlink']) {
      for (const name of ['setup.md', 'setup.mdx', '_note.mdx', 'nav.json']) {
        const file = path.join(root, 'content', 'guides', name);
        expect(changesAfter(event, file), `${event} ${name}`).to.deep.equal([sourceModule]);
      }
    }
  });

  it('does the same for a whole folder removed, as the context plugin’s is with its block', () => {
    for (const folder of [path.join('generated', 'context-plugin'), path.join('content', 'guides')]) {
      expect(changesAfter('unlinkDir', path.join(root, folder)), folder).to.deep.equal([sourceModule]);
    }
  });

  // An edit to a page already reloads; Vite's own handling covers it.
  it('leaves an edit to a page to Vite', () => {
    for (const page of [path.join(root, 'generated', 'sdks', 'go.mdx'), path.join(root, 'content', 'index.md')]) {
      expect(changesAfter('change', page), page).to.deep.equal([page]);
    }
  });

  it('ignores files added anywhere else, including beside a directory under a similar name', () => {
    for (const file of [
      path.join(root, 'src', 'routes', 'new.tsx'),
      path.join(root, 'generated-backup', 'sdks.mdx'),
      path.join(root, 'content-backup', 'index.md'),
      path.join(root, 'content', 'logo.png'),
      path.join(root, 'content', 'example.json'),
      path.join(path.dirname(root), 'generated', 'sdks.mdx')
    ]) {
      expect(changesAfter('add', file), file).to.be.empty;
    }
  });

  // The CLI writes each page under a temporary name beside it and renames it over; only the
  // rename lands on a name the collection reads.
  it('ignores the temporary file a page is written through, and reacts to its nav.json', () => {
    const temporary = path.join(root, 'generated', 'sdks', 'go.mdx.0b6f2c.tmp');

    expect(changesAfter('add', temporary)).to.be.empty;
    expect(changesAfter('unlink', temporary)).to.be.empty;
    expect(changesAfter('add', path.join(root, 'generated', 'sdks', 'nav.json'))).to.deep.equal([sourceModule]);
  });

  // On by default but on macOS, it holds a removal back 100 ms, and an open browser can then keep the page.
  it('turns off the wait of Vite’s watcher before it tells of a removal', async () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'collection-pages-reload-'));
    const server = await createServer({
      root: project,
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, ws: false },
      plugins: [collectionPagesReload()]
    });

    try {
      expect(server.watcher.options.atomic).to.be.false;
    } finally {
      await server.close();
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it('applies only to the dev server, not the build', () => {
    expect(collectionPagesReload().apply).to.equal('serve');
  });
});
