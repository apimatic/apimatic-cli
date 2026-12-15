import { RelativeFilePath } from '../file/relativeFilePath.js';
import { MergedText, Side } from './conflict-markers.js';
import { Settlement } from './conflict.js';
import { isBinary } from './file-content.js';

/**
 * A file git still holds as unmerged, as the last run left it: what is on disk now, and the two
 * sides git kept in the index; none where a side has no file, or the disk none.
 */
export class UnresolvedFile {
  constructor(
    private readonly path: RelativeFilePath,
    private readonly disk: Uint8Array | undefined,
    private readonly yours: Uint8Array | undefined,
    private readonly generated: Uint8Array | undefined
  ) {}

  /**
   * How the file settles for `side`: markers still on disk settle in place; a file a side lacks, or a
   * binary one, takes that side whole, removed where it has none, the generator's version for its own
   * side and the disk left alone for yours; text whose markers are gone was resolved by hand and stays.
   */
  public settledFor(side: Side): Settlement {
    const marked = this.disk === undefined ? undefined : MergedText.parse(this.disk);
    if (marked?.hasMarkers()) {
      return Settlement.merged({ path: this.path, content: marked.settledFor(side) });
    }
    const whole =
      this.yours === undefined || this.generated === undefined || isBinary(this.yours) || isBinary(this.generated);
    if (!whole) {
      return Settlement.kept(this.path);
    }
    const taken = side === 'generated' ? this.generated : this.yours;
    if (taken === undefined) {
      return Settlement.removed(this.path);
    }
    return side === 'generated' ? Settlement.updated({ path: this.path, content: taken }) : Settlement.kept(this.path);
  }
}
