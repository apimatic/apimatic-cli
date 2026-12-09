import { confirm, isCancel, log } from '@clack/prompts';
import { Result } from 'neverthrow';
import {
  STUB_SCHEMA_FILE_NAME,
  StubDirectoryProblem,
  StubLoadFailure
} from '../../infrastructure/mock/stub-directory-service.js';
import { ServiceError } from '../../infrastructure/service-error.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { FileProblem } from '../../types/file/file-problem.js';
import { StubProblem } from '../../types/mock/stub-format/stub-problem.js';
import { StubsReplaceProblem } from '../../types/stubs-context.js';
import { plural } from '../../utils/string-utils.js';
import { format as f } from '../format.js';
import { notZippedForUpload, withSpinner } from '../prompt.js';

export class MockGeneratePrompts {
  public generateStubs(fn: Promise<Result<NodeJS.ReadableStream, ServiceError>>) {
    return withSpinner('Generating stubs', 'Stubs generated successfully.', 'Stub generation failed.', fn);
  }

  public async overwriteStubs(directory: DirectoryPath): Promise<boolean> {
    const overwrite = await confirm({
      message: `The destination ${f.path(directory)} is not empty, do you want to overwrite?`,
      initialValue: false
    });

    if (isCancel(overwrite)) {
      return false;
    }

    return overwrite;
  }

  /** The overwrite question with no one to answer it. */
  public cannotAskToOverwrite(directory: DirectoryPath) {
    log.error(
      `The destination ${f.path(directory)} is not empty, and this run cannot ask whether to overwrite it. ` +
        `Rerun in a terminal to be asked, or with ${f.flag('force')} to overwrite.`
    );
  }

  public stubsDirectoryNotEmpty() {
    log.error('Please enter a different destination folder or remove the existing files and try again.');
  }

  public destinationContainsSource(sourceDirectory: DirectoryPath, stubsDirectory: DirectoryPath) {
    log.error(
      `The destination ${f.path(stubsDirectory)} contains your source directory ` +
        `${f.path(sourceDirectory)}, and everything in the destination is replaced by the ` +
        `stub files. Choose a destination outside it, such as ${f.flag('destination', './stubs')}.`
    );
  }

  public sourceDirectoryDoesNotExist(directory: DirectoryPath) {
    const message = `The ${f.var('src')} directory does not exist at the provided location: ${f.path(directory)}`;
    log.error(message);
  }

  public sourceNotZipped(sourceDirectory: DirectoryPath, problem: FileProblem) {
    log.error(notZippedForUpload(sourceDirectory, problem.reason));
  }

  public stubsNotGenerated(error: ServiceError) {
    log.error(error.errorMessage);
  }

  public downloadNotUnzipped(problem: FileProblem) {
    log.error(`${ServiceError.InvalidResponse.errorMessage}\n${problem.reason}`);
  }

  public stubProblems(failure: StubLoadFailure, stubsDirectory: DirectoryPath) {
    const serve = `'${f.cmdAlt('apimatic', 'mock', 'serve')}'`;
    const count = failure.kind === 'stubFiles' ? failure.problems.length : 1;
    log.error(
      `${plural(count, 'problem')} in the generated stub files, which ${serve} would refuse. ` +
        `The stubs directory ${f.relativePath(stubsDirectory)} was left as it was.`
    );
    describeLoadFailure(failure).forEach((message) => log.message(message));
  }

  public noStubsGenerated(stubsDirectory: DirectoryPath) {
    log.error(
      `No stub was generated for this API specification, so there is nothing to serve. ` +
        `The stubs directory ${f.relativePath(stubsDirectory)} was left as it was.`
    );
  }

  public stubsNotWritten(stubsDirectory: DirectoryPath, problem: StubsReplaceProblem) {
    log.error(describeReplaceProblem(problem, stubsDirectory));
  }

  public stubsGenerated(stubsDirectory: DirectoryPath, stubCount: number) {
    log.info(`The stubs directory ${f.relativePath(stubsDirectory)} now holds ${plural(stubCount, 'stub')}.`);
  }

  // Double quotes, not `f.path`: single quotes are not quoting to `cmd.exe`.
  public serveCommand(stubsDirectory: DirectoryPath) {
    const quotedPath = `"${stubsDirectory.relativeTo(DirectoryPath.workingDirectory())}"`;
    const command = f.cmdAlt('apimatic', 'mock', 'serve', '--stubs', quotedPath);

    log.message(`Run '${command}' to serve them.`);
  }
}

function describeReplaceProblem(problem: StubsReplaceProblem, stubsDirectory: DirectoryPath): string {
  const notWritten = `The stubs could not be written to ${f.relativePath(stubsDirectory)}: ${problem.reason}`;
  switch (problem.kind) {
    case 'notEmptied':
      return notWritten;
    case 'notWritten':
      return `${notWritten}\nThe stub files it held were removed first, so it now holds at most a part of the new ones.`;
  }
}

function describeLoadFailure(failure: StubLoadFailure): string[] {
  switch (failure.kind) {
    case 'directory':
      return [describeDirectoryProblem(failure.problem)];
    case 'schemaUnreadable':
      return [underFile(STUB_SCHEMA_FILE_NAME, [`The stub schema could not be read: ${failure.reason}`])];
    case 'schemaRefused':
      return [underFile(STUB_SCHEMA_FILE_NAME, [failure.message])];
    case 'stubFiles':
      return [...new Set(failure.problems.map((problem) => problem.file))].map((file) =>
        underFile(file, failure.problems.filter((problem) => problem.file === file).map(located))
      );
  }
}

function describeDirectoryProblem(problem: StubDirectoryProblem): string {
  switch (problem.kind) {
    case 'missing':
      return 'The stubs directory does not exist.';
    case 'notADirectory':
      return 'This is a file; the stubs directory is the folder that holds the stub files.';
    case 'unreadable':
      return `The stubs directory could not be read: ${problem.reason}`;
  }
}

function underFile(file: string, lines: readonly string[]): string {
  return [f.var(file), ...lines.map((line) => `  ${line}`)].join('\n');
}

function located(problem: StubProblem): string {
  const stub = problem.stub === undefined ? '' : `[${problem.stub}] `;
  const pointer = problem.path.length === 0 ? '' : `${problem.path}: `;
  return `${stub}${pointer}${problem.message}`;
}
