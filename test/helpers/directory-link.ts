import fs from 'node:fs';
import path from 'node:path';

/** A link at `linkPath` to the directory `target`, its parent directories made first. */
export function linkDirectory(linkPath: string, target: string): void {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  // A junction is the only link type Windows grants without elevation.
  fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}
