import { FileWatch } from '../../infrastructure/file-watch-service.js';
import { FilePath } from '../file/filePath.js';

type Watch = Pick<FileWatch, 'close'>;

/** The watches of the header and footer files, which follow `apimatic.json` as it names other files. */
export class WatchedHtmlFiles {
  private watches: { file: FilePath; watch: Watch }[] = [];

  /** `open` starts a file's watch, or answers undefined when it cannot, having said why. */
  constructor(private readonly open: (file: FilePath) => Watch | undefined) {}

  public follow(files: FilePath[]): void {
    const isNamed = (watched: { file: FilePath }) => files.some((file) => file.isEqual(watched.file));
    for (const { watch } of this.watches.filter((watched) => !isNamed(watched))) {
      // Not waited on: the save being handled may be this file's own, which its close waits for.
      void watch.close();
    }
    const kept = this.watches.filter(isNamed);
    const opened = files
      .filter((file) => !kept.some((watched) => watched.file.isEqual(file)))
      .flatMap((file) => {
        const watch = this.open(file);
        return watch === undefined ? [] : [{ file, watch }];
      });
    this.watches = [...kept, ...opened];
  }

  public async close(): Promise<void> {
    await Promise.all(this.watches.map(({ watch }) => watch.close()));
    this.watches = [];
  }
}
