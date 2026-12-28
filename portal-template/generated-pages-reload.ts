import path from 'node:path';
import type { Plugin } from 'vite';

/** Where the CLI copies the user's pages and writes the ones it generates, as `src/lib/source.ts` names them. */
const COLLECTION_DIRECTORIES = ['content', 'generated'];

/** The module that declares the collections, and so holds the glob of their files. */
const SOURCE_MODULE = 'src/lib/source.ts';

/**
 * The files the collections read: their pages and each `nav.json`. The CLI writes each one
 * beside itself under a temporary name and renames it over, and those names are left out.
 */
const COLLECTED_FILE = /\.(md|mdx|json)$/;

/**
 * fumadocs-mdx expands each collection into a glob of imports when it transforms
 * `src/lib/source.ts`, and under `vite dev` it does not expand it again when a file is added
 * or removed: an added page never appears, and a removed one fails every request until the
 * server restarts. `portal serve` adds and removes pages in both directories, so an add or remove
 * there is passed on as an edit to that module, which Vite transforms again.
 */
export function generatedPagesReload(): Plugin {
  return {
    name: 'apimatic:generated-pages-reload',
    apply: 'serve',
    configureServer(server) {
      const directories = COLLECTION_DIRECTORIES.map((name) => path.resolve(server.config.root, name));
      const isCollected = (file: string) => directories.some((directory) => isInside(directory, file));
      const sourceModule = path.resolve(server.config.root, SOURCE_MODULE);
      const reload = () => server.watcher.emit('change', sourceModule);
      const onFileAddedOrRemoved = (file: string) => {
        if (isCollected(file) && COLLECTED_FILE.test(file)) {
          reload();
        }
      };
      server.watcher.on('add', onFileAddedOrRemoved);
      server.watcher.on('unlink', onFileAddedOrRemoved);
      server.watcher.on('unlinkDir', (folder: string) => {
        if (isCollected(folder)) {
          reload();
        }
      });
    }
  };
}

// `path.relative` compares case-insensitively on Windows, as the file system there does.
function isInside(directory: string, file: string): boolean {
  const relative = path.relative(directory, path.resolve(file));
  return relative.length > 0 && relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative);
}
