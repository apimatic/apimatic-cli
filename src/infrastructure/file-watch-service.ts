import fs from 'node:fs';
import path from 'node:path';
import { err, ok, Result } from 'neverthrow';
import { DirectoryPath } from '../types/file/directoryPath.js';
import { FileName } from '../types/file/fileName.js';
import { FilePath } from '../types/file/filePath.js';
import { errorMessage } from '../utils/error-utils.js';

/**
 * How long the events of one save are gathered before it is reported. An editor saves in
 * several steps -- truncate and write, or write a copy and rename it over the original -- and
 * each arrives as its own event, the first while the file may still be empty.
 */
export const SETTLE_MS = 150;

export interface FileWatch {
  /**
   * Handles the file as though it had just been saved, in turn with any save being handled.
   * For a caller that read the file some time before the watch began.
   */
  recheck(): void;
  /**
   * Stops watching, and resolves once a save already being handled is done with, so the
   * caller can take down what the handler writes to. Nothing is reported after it is called,
   * not even a save still gathering.
   */
  close(): Promise<void>;
}

/** A watch of several files, whose saves that settle together, as those of a Save All do, are handled as one. */
export interface FilesWatch extends FileWatch {
  /** Watches these files from now on, and no others, until closed; answers each it could not begin to watch, with why. */
  follow(files: FilePath[]): { file: FilePath; reason: string }[];
}

/** Starts the platform's watch, reporting each event through `notify`; answers with what stops it. */
type StartWatch = (notify: () => void, fail: (error: unknown) => void) => () => void;

export class FileWatchService {
  public constructor(private readonly platform: NodeJS.Platform = process.platform) {}

  /** Calls `onChange` once per settled save of the files it follows, one at a time; their folders may come and go. */
  public watchFiles(
    directory: DirectoryPath,
    onChange: (saved: FilePath[]) => Promise<void>,
    onFailed: (file: FilePath, reason: string) => void
  ): Result<FilesWatch, string> {
    const watched = new Map<string, { file: FilePath; stop: () => void }>();
    const saved = new Map<string, FilePath>();
    let root = '';
    let closed = false;
    let notifySave: () => void = () => undefined;
    const unwatch = (key: string) => {
      watched.get(key)?.stop();
      watched.delete(key);
    };
    const handle = async () => {
      const files = [...saved.values()];
      saved.clear();
      await onChange(files);
    };
    // No watch of its own that could fail: each file's fails alone, and is told through `onFailed`.
    const settled = settledWatch(
      handle,
      () => undefined,
      (notify) => {
        root = realPath(directory);
        notifySave = notify;
        return () => [...watched.keys()].forEach(unwatch);
      }
    );
    return settled.map((watch) => ({
      close: async () => {
        closed = true;
        await watch.close();
      },
      recheck: () => {
        for (const { file } of watched.values()) {
          saved.set(file.toString(), file);
        }
        watch.recheck();
      },
      follow: (files) => {
        // A save still being handled as the watch closes follows its files, and must not watch them again.
        if (closed) {
          return [];
        }
        const named = new Set(files.map((file) => file.toString()));
        [...watched.keys()].filter((key) => !named.has(key)).forEach(unwatch);
        return files.flatMap((file) => {
          const key = file.toString();
          if (watched.has(key)) {
            return [];
          }
          const names = path.relative(directory.toString(), key).split(path.sep);
          const notify = () => {
            saved.set(key, file);
            notifySave();
          };
          const fail = (error: unknown) => {
            unwatch(key);
            onFailed(file, errorMessage(error));
          };
          try {
            watched.set(key, { file, stop: watchEachFolderTo(root, names, notify, fail) });
            return [];
          } catch (error) {
            return [{ file, reason: errorMessage(error) }];
          }
        });
      }
    }));
  }

  /**
   * As `watchFiles`, for a save of any file at any depth below `directory`, but for one whose name or
   * a folder on whose way `isIgnored` answers true for, such as an editor's swap file.
   */
  public watchTree(
    directory: DirectoryPath,
    onChange: () => Promise<void>,
    onFailed: (reason: string) => void,
    isIgnored: (name: string) => boolean = () => false
  ): Result<FileWatch, string> {
    return settledWatch(onChange, onFailed, (notify, fail) => {
      const root = realPath(directory);
      // Elsewhere Node watches each file, and loses one an editor saves by renaming a new one over it.
      if (this.platform === 'win32' || this.platform === 'darwin') {
        const watcher = fs.watch(root, { recursive: true }, (_event, changed) => {
          if (changed === null || !changed.toString().split(/[\\/]/).some(isIgnored)) {
            notify();
          }
        });
        watcher.on('error', fail);
        return () => watcher.close();
      }
      return watchEachDirectory(root, isIgnored, notify, fail);
    });
  }
}

// On Windows, libuv aborts the whole process at the first event under a directory named by
// its 8.3 short name, as a TEMP of C:\Users\RUNNER~1\... is, so the real path is watched.
function realPath(directory: DirectoryPath): string {
  return fs.realpathSync.native(directory.toString());
}

function settledWatch(
  onChange: () => Promise<void>,
  onFailed: (reason: string) => void,
  start: StartWatch
): Result<FileWatch, string> {
  let stop: () => void = () => undefined;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let waiting = false;
  let running: Promise<void> = Promise.resolve();

  const report = () => {
    timer = undefined;
    if (waiting) {
      return;
    }
    waiting = true;
    running = running.then(async () => {
      waiting = false;
      if (!closed) {
        await onChange().catch(() => undefined);
      }
    });
  };
  const notify = () => {
    if (closed) {
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(report, SETTLE_MS);
  };
  const fail = (error: unknown) => {
    if (closed) {
      return;
    }
    closed = true;
    clearTimeout(timer);
    stop();
    onFailed(errorMessage(error));
  };

  try {
    stop = start(notify, fail);
  } catch (error) {
    return err(errorMessage(error));
  }

  return ok({
    recheck: () => {
      if (!closed) {
        report();
      }
    },
    close: async () => {
      closed = true;
      clearTimeout(timer);
      stop();
      await running;
    }
  });
}

/** One watch per folder from `root` to the file `names` lead to: only the folder above hears one made again. */
function watchEachFolderTo(
  root: string,
  names: string[],
  notify: () => void,
  fail: (error: unknown) => void
): () => void {
  // In order of depth: the first is on `root`, and the first folder that is not there ends them.
  const watchers: fs.FSWatcher[] = [];

  const closeFrom = (depth: number) => {
    for (const watcher of watchers.splice(depth)) {
      watcher.close();
    }
  };

  const watchFolder = (folder: string, depth: number): fs.FSWatcher => {
    const awaited = new FileName(names[depth]);
    const watcher = fs.watch(folder, (event, changed) => {
      // Some platforms leave the name out of an event; one without it may be of this name.
      if (changed !== null && !awaited.is(changed.toString())) {
        return;
      }
      if (depth === names.length - 1) {
        notify();
        return;
      }
      // A folder made, taken away or renamed. A 'change' is a save inside it, which its own watch hears.
      if (event === 'rename' || changed === null) {
        try {
          watchFrom(depth + 1);
        } catch (error) {
          fail(error);
          return;
        }
        notify();
      }
    });
    watcher.on('error', (error) => (depth === 0 ? fail(error) : closeFrom(depth)));
    return watcher;
  };

  const watchFrom = (depth: number) => {
    // Windows goes on reporting a watched folder that was taken away until its watch closes.
    closeFrom(depth);
    for (let at = depth; at < names.length; at += 1) {
      const folder = path.join(root, ...names.slice(0, at));
      if (!fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
        return;
      }
      watchers.push(watchFolder(fs.realpathSync.native(folder), at));
    }
  };

  try {
    watchFrom(0);
  } catch (error) {
    closeFrom(0);
    throw error;
  }
  return () => closeFrom(0);
}

/** One watch per directory, as `watchFiles` keeps one per folder: a directory's watch hears a file renamed over. */
function watchEachDirectory(
  root: string,
  isIgnored: (name: string) => boolean,
  notify: () => void,
  fail: (error: unknown) => void
): () => void {
  const watchers = new Map<string, fs.FSWatcher>();

  const unwatch = (directory: string) => {
    watchers.get(directory)?.close();
    watchers.delete(directory);
  };

  const watchDirectory = (directory: string) => {
    const watcher = fs.watch(directory, (_event, changed) => {
      if (changed !== null && isIgnored(changed.toString())) {
        return;
      }
      try {
        // Windows goes on reporting a watched directory that was taken away until its watch closes.
        if (!fs.existsSync(directory)) {
          unwatch(directory);
        } else if (changed !== null) {
          watchTreeBelow(path.join(directory, changed.toString()));
        }
      } catch (error) {
        fail(error);
        return;
      }
      notify();
    });
    watcher.on('error', (error) => (directory === root ? fail(error) : unwatch(directory)));
    watchers.set(directory, watcher);
  };

  const watchTreeBelow = (directory: string) => {
    if (watchers.has(directory) || !fs.lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
      return;
    }
    watchDirectory(directory);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && !isIgnored(entry.name)) {
        watchTreeBelow(path.join(directory, entry.name));
      }
    }
  };

  try {
    watchTreeBelow(root);
  } catch (error) {
    [...watchers.keys()].forEach(unwatch);
    throw error;
  }
  return () => [...watchers.keys()].forEach(unwatch);
}
