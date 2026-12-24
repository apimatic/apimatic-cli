import fs from 'node:fs/promises';
import { err, ok, Result } from 'neverthrow';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { FilePath } from '../../types/file/filePath.js';
import { isStubFileName, loadStubs, StubFile } from '../../types/mock/stub-format/stub-loader.js';
import { StubProblem } from '../../types/mock/stub-format/stub-problem.js';
import { StubSchema } from '../../types/mock/stub-format/stub-schema.js';
import { StubSet } from '../../types/mock/stub-format/stub.js';
import { errorMessage } from '../../utils/error-utils.js';
import { envInfo } from '../env-info.js';

export const STUB_SCHEMA_FILE_NAME = 'mock-stubs.schema.json';

export type StubDirectoryProblem =
  | { readonly kind: 'missing' }
  | { readonly kind: 'notADirectory' }
  | { readonly kind: 'unreadable'; readonly reason: string };

/** `schemaRefused` carries the sentence of `StubSchema.read`; `schemaUnreadable` is the file that could not be read or parsed. */
export type StubLoadFailure =
  | { readonly kind: 'directory'; readonly problem: StubDirectoryProblem }
  | { readonly kind: 'schemaUnreadable'; readonly reason: string }
  | { readonly kind: 'schemaRefused'; readonly message: string }
  | { readonly kind: 'stubFiles'; readonly problems: readonly StubProblem[] };

export class StubDirectoryService {
  /** Loads the stub files at the top of a directory; subfolders are not read. */
  public async load(directory: DirectoryPath): Promise<Result<StubSet, StubLoadFailure>> {
    const schema = await StubDirectoryService.schema();
    if (schema.isErr()) {
      return err(schema.error);
    }
    const names = await StubDirectoryService.stubFileNames(directory);
    if (names.isErr()) {
      return err({ kind: 'directory', problem: names.error });
    }
    const files = await Promise.all(names.value.map((name) => StubDirectoryService.read(directory, name)));
    return loadStubs(files, schema.value).mapErr((problems): StubLoadFailure => ({ kind: 'stubFiles', problems }));
  }

  private static async stubFileNames(directory: DirectoryPath): Promise<Result<string[], StubDirectoryProblem>> {
    try {
      if (!(await fs.stat(directory.toString())).isDirectory()) {
        return err({ kind: 'notADirectory' });
      }
    } catch {
      return err({ kind: 'missing' });
    }
    try {
      const entries = await fs.readdir(directory.toString(), { withFileTypes: true });
      return ok(
        entries.filter((entry) => !entry.isDirectory() && isStubFileName(entry.name)).map((entry) => entry.name)
      );
    } catch (error) {
      return err({ kind: 'unreadable', reason: errorMessage(error) });
    }
  }

  private static async read(directory: DirectoryPath, name: string): Promise<StubFile> {
    try {
      return { name, content: ok(await fs.readFile(FilePath.resolve(directory, name).toString())) };
    } catch (error) {
      return { name, content: err(errorMessage(error)) };
    }
  }

  private static async schema(): Promise<Result<StubSchema, StubLoadFailure>> {
    const file = FilePath.resolve(envInfo.packageRoot(), STUB_SCHEMA_FILE_NAME);
    let document: unknown;
    try {
      document = JSON.parse(await fs.readFile(file.toString(), 'utf8'));
    } catch (error) {
      return err({ kind: 'schemaUnreadable', reason: errorMessage(error) });
    }
    return StubSchema.read(document).mapErr((message): StubLoadFailure => ({ kind: 'schemaRefused', message }));
  }
}
