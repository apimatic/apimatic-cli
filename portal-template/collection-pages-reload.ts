import path from 'node:path';
import type { Plugin } from 'vite';

/** Where the CLI copies the user's pages and writes the ones it generates, as `src/lib/source.ts` names them. */
export const COLLECTION_DIRECTORIES = ['content', 'generated'];

/** The module that declares the collections, and so holds the glob of their files. */
const SOURCE_MODULE = 'src/lib/source.ts';

const PAGE_EXTENSIONS = new Set(['.md', '.mdx']);

/** Passes a page added or removed on as an edit to the module that globs them: see `.ai/instructions.md`. */
export function collectionPagesReload(): Plugin {
  return {
    name: 'apimatic:collection-pages-reload',
    apply: 'serve',
    // Held back 100 ms by default, a removed page's reload can reach a browser already loading, and be lost.
    config: () => ({ server: { watch: { atomic: false } } }),
    configureServer(server) {
      const directories = COLLECTION_DIRECTORIES.map((name) => path.resolve(server.config.root, name));
      const isInCollection = (file: string) => directories.some((directory) => isInside(directory, file));
      const sourceModule = path.resolve(server.config.root, SOURCE_MODULE);
      const reload = () => server.watcher.emit('change', sourceModule);
      const onFileAddedOrRemoved = (file: string) => {
        if (isInCollection(file) && isPageOrNavigation(file)) {
          reload();
        }
      };
      server.watcher.on('add', onFileAddedOrRemoved);
      server.watcher.on('unlink', onFileAddedOrRemoved);
      server.watcher.on('unlinkDir', (folder: string) => {
        if (isInCollection(folder)) {
          reload();
        }
      });
    }
  };
}

// Not the temporary name the CLI writes each file under before renaming it.
function isPageOrNavigation(file: string): boolean {
  return path.basename(file) === 'nav.json' || PAGE_EXTENSIONS.has(path.extname(file));
}

// `path.relative` compares case-insensitively on Windows, as the file system there does.
function isInside(directory: string, file: string): boolean {
  const relative = path.relative(directory, path.resolve(file));
  return relative.length > 0 && relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative);
}
