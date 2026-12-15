import { EndpointStub } from '../stub-format/stub.js';
import { levenshtein } from '../text/text-distance.js';
import { Difference } from './difference.js';
import { parsePreference } from './preference.js';
import { RequestModel } from './request-model.js';
import { differencesFrom } from './stub-matcher.js';

/** A stub, every way the request differs from it, and the weighted distance those differences add up to. */
export interface Candidate {
  readonly stub: EndpointStub;
  readonly differences: readonly Difference[];
  readonly distance: number;
}

/** Another path is most likely another operation, so it weighs more than any one other difference. */
const WRONG_PATH = 100;
/** Another method on the same path is still the wrong operation, but a close one. */
const WRONG_METHOD = 50;
/** An error stub the request did not ask for. */
const UNREQUESTED_ERROR = 10;
/** A stub of another named example; sinks it below the one the request asked for, whatever else differs there. */
const OTHER_EXAMPLE = 10;
/** The "none of the alternatives" summary line, which the alternatives it precedes already count. */
const AUTH_SUMMARY = 0;
/** A query key the stub does not take; the request was more likely meant for a stub that takes it with another value, so that stub is reported. */
const UNWANTED_QUERY_KEY = 2;
const ANY_OTHER = 1;

/** A request that names its operation (`Prefer: operation=`) is explained by a stub of that operation whenever one exists, however near another's is. */
export function rankStubs(stubs: readonly EndpointStub[], request: RequestModel): Candidate[] {
  const named = parsePreference(request.header('Prefer')).operation;
  const ofAnother = (stub: EndpointStub) => named !== undefined && stub.operation !== named;
  return [
    ...byDistance(
      stubs.filter((stub) => !ofAnother(stub)),
      request
    ),
    ...byDistance(stubs.filter(ofAnother), request)
  ];
}

function byDistance(stubs: readonly EndpointStub[], request: RequestModel): Candidate[] {
  const ranked = stubs
    .map((stub) => candidateOf(stub, request))
    .map((candidate, index) => ({ candidate, index }))
    .sort(
      (first, second) =>
        first.candidate.distance - second.candidate.distance ||
        first.candidate.differences.length - second.candidate.differences.length ||
        Number(first.candidate.stub.kind === 'error') - Number(second.candidate.stub.kind === 'error') ||
        first.index - second.index
    )
    .map(({ candidate }) => candidate);
  return successFirst(ranked, request);
}

/** A request that asks for no error gets a success stub ahead of an error stub, so the report names what really differs rather than a missing `Prefer`. */
function successFirst(ranked: Candidate[], request: RequestModel): Candidate[] {
  const [top] = ranked;
  const asked = parsePreference(request.header('Prefer')).code;
  if (top?.stub.kind !== 'error' || (asked !== undefined && asked >= 400)) {
    return ranked;
  }
  const explains = ({ stub, differences }: Candidate) =>
    stub.kind === 'success' &&
    (stub.operation === top.stub.operation || differences.every(({ where }) => where !== 'path' && where !== 'method'));
  return [...ranked.filter(explains), ...ranked.filter((candidate) => !explains(candidate))];
}

function candidateOf(stub: EndpointStub, request: RequestModel): Candidate {
  const differences = differencesFrom(stub, request);
  const distance = differences.reduce((sum, difference) => sum + weight(difference, stub, request), 0);
  return { stub, differences, distance };
}

function weight(difference: Difference, stub: EndpointStub, request: RequestModel): number {
  const { where, name, actual } = difference;
  if (where === 'path') {
    return WRONG_PATH + levenshtein(stub.route.path.toString(), request.path);
  }
  if (where === 'method') {
    return WRONG_METHOD;
  }
  if (where === 'header' && name === 'Prefer' && actual === 'absent' && stub.kind === 'error') {
    return UNREQUESTED_ERROR;
  }
  if (where === 'header' && name === 'Prefer' && actual.startsWith('example=')) {
    return OTHER_EXAMPLE;
  }
  if (where === 'auth' && name === '') {
    return AUTH_SUMMARY;
  }
  // A stub takes a key it has a value for; one it leaves out of its set, or declares absent, it does not take.
  const takes =
    stub.kind === 'success' && stub.query.rules.some((rule) => rule.name === name && rule.rule.kind !== 'absent');
  return where === 'query' && stub.kind === 'success' && !takes ? UNWANTED_QUERY_KEY : ANY_OTHER;
}
