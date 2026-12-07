import { FilePath } from '../file/filePath.js';

/** What it needs of a watch. */
interface Watch {
  close(): Promise<void>;
}

/** The watches of the header and footer files, which follow `apimatic.json` as it names other files. */
export class WatchedHtmlFiles {
  private readonly watches = new Map<string, Watch>();

  /** `open` starts a file's watch, or answers undefined when it cannot, having said why. */
  constructor(private readonly open: (file: FilePath) => Watch | undefined) {}

  /** Watches `files`: a file kept keeps its watch, one no longer named loses it, and one newly named gains one. */
  public follow(files: FilePath[]): void {
    for (const [path, watch] of this.watches) {
      if (!files.some((file) => file.toString() === path)) {
        // Not waited on: the save being handled may be this file's own, which its close waits for.
        void watch.close();
        this.watches.delete(path);
      }
    }
    for (const file of files) {
      if (!this.watches.has(file.toString())) {
        const watch = this.open(file);
        if (watch !== undefined) {
          this.watches.set(file.toString(), watch);
        }
      }
    }
  }

  public async close(): Promise<void> {
    await Promise.all([...this.watches.values()].map((watch) => watch.close()));
    this.watches.clear();
  }
}
