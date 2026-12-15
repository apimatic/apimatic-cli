import {
  STUB_SCHEMA_FILE_NAME,
  StubDirectoryProblem,
  StubLoadFailure
} from '../../infrastructure/mock/stub-directory-service.js';
import { FileProblems, problemsByFile } from '../../types/mock/stub-format/stub-problem.js';
import { format as f } from '../format.js';

/** A directory or a schema fails as one problem; stub files fail with one for each fault. */
export function problemCount(failure: StubLoadFailure): number {
  return failure.kind === 'stubFiles' ? failure.problems.length : 1;
}

/** Shared by `mock generate` and `mock serve`. Each loads a directory of its own, so each words a problem of that directory. */
export function describeLoadFailure(
  failure: StubLoadFailure,
  describeDirectory: (problem: StubDirectoryProblem) => string[]
): string[] {
  switch (failure.kind) {
    case 'directory':
      return describeDirectory(failure.problem);
    case 'schemaUnreadable':
      return [
        underFile({ file: STUB_SCHEMA_FILE_NAME, lines: [`The stub schema could not be read: ${failure.reason}`] })
      ];
    case 'schemaRefused':
      return [underFile({ file: STUB_SCHEMA_FILE_NAME, lines: [failure.message] })];
    case 'stubFiles':
      return problemsByFile(failure.problems).map(underFile);
  }
}

function underFile({ file, lines }: FileProblems): string {
  return [f.var(file), ...lines.map((line) => `  ${line}`)].join('\n');
}
