import { err, ok, Result } from 'neverthrow';
import { FileService } from '../infrastructure/file-service.js';
import { errorMessage } from '../utils/error-utils.js';
import { DirectoryPath } from './file/directoryPath.js';
import { FileName } from './file/fileName.js';

// A stubs directory that is a repository keeps its history; nothing else outlives a new set.
const KEPT = [new FileName('.git')];

/** `notEmptied` failed while the last set was being removed; `notWritten` failed after it, with the directory already emptied. */
export type StubsReplaceProblem = { readonly kind: 'notEmptied' | 'notWritten'; readonly reason: string };

export class StubsContext {
  private readonly fileService = new FileService();

  constructor(private readonly stubsDirectory: DirectoryPath) {}

  public async exists(): Promise<boolean> {
    return !(await this.fileService.directoryEmpty(this.stubsDirectory));
  }

  /** Never a merge: `mock serve` loads every file here, so one left from the last set would repeat a stub name. */
  public async replaceWith(stubFiles: DirectoryPath): Promise<Result<void, StubsReplaceProblem>> {
    try {
      await this.fileService.cleanDirectoryExcluding(this.stubsDirectory, KEPT);
    } catch (error) {
      return err({ kind: 'notEmptied', reason: errorMessage(error) });
    }
    try {
      await this.fileService.copyDirectoryContents(stubFiles, this.stubsDirectory);
      return ok(undefined);
    } catch (error) {
      return err({ kind: 'notWritten', reason: errorMessage(error) });
    }
  }
}
