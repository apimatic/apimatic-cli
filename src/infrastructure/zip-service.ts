import fs from 'fs';
import yazl from 'yazl';
import AdmZip from 'adm-zip';
import { err, ok, Result } from 'neverthrow';
import { DirectoryPath } from '../types/file/directoryPath.js';
import { FileName } from '../types/file/fileName.js';
import { FilePath } from '../types/file/filePath.js';
import { NO_PATHS, RelativePaths } from '../types/file/relative-paths.js';
import { errorMessage } from '../utils/error-utils.js';

export class ZipService {
  /** Zips everything under `sourceDir` but the files and directories `excluding` names below it. */
  public async archive(
    sourceDir: DirectoryPath,
    outputZipPath: FilePath,
    excluding: RelativePaths = NO_PATHS
  ): Promise<Result<void, string>> {
    try {
      const excluded: Excluded = {
        files: new Set(excluding.files.map(String)),
        directories: new Set(excluding.directories.map(String))
      };
      await writeZip(outputZipPath, entriesUnder(sourceDir, '', excluded));
      return ok(undefined);
    } catch (error) {
      await fs.promises.rm(outputZipPath.toString(), { force: true }).catch(() => undefined);
      return err(errorMessage(error));
    }
  }

  /** False for a file that is no archive, as for one without the entry: either way the entry is not there. */
  public async holdsEntry(sourceFile: FilePath, entryName: string): Promise<boolean> {
    try {
      return new AdmZip(sourceFile.toString()).getEntry(entryName) !== null;
    } catch {
      return false;
    }
  }

  public async unArchive(sourceFile: FilePath, destinationDirectory: DirectoryPath): Promise<Result<void, string>> {
    try {
      extract(sourceFile, destinationDirectory);
      return ok(undefined);
    } catch (error) {
      return err(errorMessage(error));
    }
  }
}

type ZipEntry = { file: FilePath; metadataPath: string };

/** What stays out of a zip, each by its path inside the zip. */
type Excluded = { files: ReadonlySet<string>; directories: ReadonlySet<string> };

const MAX_FILES = 100_000;
const MAX_SIZE = 1_000_000_000; // 1 GB

/** Every file below `dir` but what `excluded` names, each with its path inside the zip; an excluded directory is never walked. */
function entriesUnder(dir: DirectoryPath, relativePrefix: string, excluded: Excluded): ZipEntry[] {
  return fs.readdirSync(dir.toString(), { withFileTypes: true }).flatMap((entry) => {
    // Always use forward slashes as metadataPath — zip format requires it
    const metadataPath = relativePrefix ? `${relativePrefix}/${entry.name}` : entry.name;
    if ((entry.isDirectory() ? excluded.directories : excluded.files).has(metadataPath)) {
      return [];
    }
    return entry.isDirectory()
      ? entriesUnder(dir.join(entry.name), metadataPath, excluded)
      : [{ file: new FilePath(dir, new FileName(entry.name)), metadataPath }];
  });
}

function writeZip(outputZipPath: FilePath, entries: readonly ZipEntry[]): Promise<void> {
  const zipFile = new yazl.ZipFile();

  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outputZipPath.toString());
    zipFile.on('error', (error: Error) => output.destroy(error));
    output.on('error', reject);
    output.on('close', resolve);
    zipFile.outputStream.pipe(output);
    for (const { file, metadataPath } of entries) {
      zipFile.addFile(file.toString(), metadataPath);
    }
    zipFile.end();
  });
}

function extract(sourceFile: FilePath, destinationDirectory: DirectoryPath) {
  // adm-zip extracts synchronously, with no per-entry read streams. This
  // avoids a hang on Node 22+ where yauzl/fd-slicer (used by extract-zip)
  // builds STORED-entry read streams that deliver every byte but never emit
  // `end`, leaving the extraction promise pending forever — even though all
  // files have already been written to disk — which crashes the CLI with
  // "unsettled top-level await" / exit code 13.
  const zip = new AdmZip(sourceFile.toString());
  const entries = zip.getEntries();

  if (entries.length > MAX_FILES) {
    throw new Error('Reached max. file count');
  }
  let totalSize = 0;
  for (const entry of entries) {
    // adm-zip writes a deflated entry up to its declared size and a stored one at its compressed size.
    totalSize += Math.max(entry.header.size, entry.header.compressedSize);
    if (totalSize > MAX_SIZE) {
      throw new Error('Reached max. size');
    }
  }

  zip.extractAllTo(destinationDirectory.toString(), /* overwrite */ true);
}
