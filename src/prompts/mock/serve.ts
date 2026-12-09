import { log } from '@clack/prompts';
import { Listen, ListenProblem } from '../../infrastructure/mock/listen.js';
import { ListenRefusal } from '../../infrastructure/mock/listeners.js';
import {
  STUB_SCHEMA_FILE_NAME,
  StubDirectoryProblem,
  StubLoadFailure
} from '../../infrastructure/mock/stub-directory-service.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { REQUEST_LOG_PATH } from '../../types/mock/routing/admin-api.js';
import { LoggedRequest, Outcome } from '../../types/mock/routing/request-log.js';
import { FileProblems, problemsByFile } from '../../types/mock/stub-format/stub-problem.js';
import { plural } from '../../utils/string-utils.js';
import { format as f } from '../format.js';

/** What a test harness looks for on stdout to learn where the mock listens. */
export const URL_MARKER = 'MOCKSERVER_URL=';

/** Plain text: the command hands it to oclif, which reports a flag before anything of clack's is printed. */
export function describeListenProblem(problem: ListenProblem): string {
  switch (problem.kind) {
    case 'notAnAddress':
      return `'${problem.written}' is neither localhost nor an IP address.`;
    case 'zoneIndex':
      return `'${problem.written}' has a zone index, which the mock's URL could not carry; give an IPv6 address without one.`;
    case 'freePortOffLocalhost':
      return `The host ${problem.host} needs a port other than 0: a free port is found on localhost alone.`;
  }
}

export class MockServePrompts {
  /** Shown before the stubs are generated for a project that has none yet, which is what its developer would do next. */
  public stubsMissing(stubsDirectory: DirectoryPath, sourceDirectory: DirectoryPath) {
    const message =
      `The stubs directory ${f.relativePath(stubsDirectory)} holds no stub files, ` +
      `so they are generated from ${f.relativePath(sourceDirectory)} before the mock starts.`;
    log.warn(message);
  }

  /** The marker line is plain text, no colour and nothing after the origin, because a harness in any language reads it. */
  public mockServed(url: string, stubsDirectory: DirectoryPath, stubCount: number) {
    log.message(`${URL_MARKER}${url}`);
    log.message(
      [
        `The mock is running at ${f.link(url)}, serving ${plural(stubCount, 'stub')} from ${f.path(stubsDirectory)}.`,
        `A request no stub describes is answered 418 with the difference from the closest stub.`,
        `The requests it received are listed at ${f.link(url + REQUEST_LOG_PATH)}.`,
        '',
        'Press CTRL+C to stop the server.'
      ].join('\n')
    );
  }

  public stubProblems(failure: StubLoadFailure, stubsDirectory: DirectoryPath) {
    const count = failure.kind === 'stubFiles' ? failure.problems.length : 1;
    log.error(`${plural(count, 'problem')} in the stubs of ${f.path(stubsDirectory)}; the mock was not started.`);
    describeLoadFailure(failure).forEach((message) => log.message(message));
  }

  public noStubsServed(stubsDirectory: DirectoryPath) {
    const message =
      `The stubs directory ${f.relativePath(stubsDirectory)} holds no stub files, ` +
      `so every request is answered 418.`;
    log.warn(message);
  }

  public notListening(where: Listen, refusal: ListenRefusal) {
    const place = where.kind === 'fixed' ? where.host.origin(where.port) : 'a free port on localhost';
    log.error(`The mock could not start on ${place}: ${describeRefusal(refusal)}.`);
    log.message(`Pass another ${f.flag('port')}, or ${f.flag('port', '0')} for a free one.`);
  }

  /** On stderr, so that stdout carries only what a harness reads. */
  public requestServed(request: LoggedRequest) {
    log.message(`${request.line} -> ${request.status}${outcomeText(request.outcome)}`, { output: process.stderr });
  }

  public stopping() {
    log.info('Stopping the mock.');
  }
}

/** Only a problem of the directory itself names the flags: another directory would not mend a stub file. */
function describeLoadFailure(failure: StubLoadFailure): string[] {
  switch (failure.kind) {
    case 'directory':
      return [
        describeDirectoryProblem(failure.problem),
        `Pass the directory that holds your stub files as ${f.flag('stubs')}, ` +
          `or a project with an API specification as ${f.flag('input')} to have them generated.`
      ];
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

function describeRefusal(refusal: ListenRefusal): string {
  switch (refusal.kind) {
    case 'portInUse':
      return 'the port is already in use';
    case 'portAnswered':
      return `the port is already in use (something answers at ${refusal.at.authority(refusal.port)})`;
    case 'notAllowed':
      return 'this process is not allowed to listen on the port';
    case 'addressMissing':
      return `this machine has no address ${refusal.address}`;
    case 'other':
      return refusal.message;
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

function underFile({ file, lines }: FileProblems): string {
  return [f.var(file), ...lines.map((line) => `  ${line}`)].join('\n');
}

function outcomeText(outcome: Outcome): string {
  switch (outcome.kind) {
    case 'stub':
      return ` ${outcome.name}`;
    case 'served':
      return ' OAuth2 server';
    case 'miss':
      return ` ${outcome.summary}`;
  }
}
