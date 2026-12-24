/** Something wrong with a stub file, located precisely enough to fix without searching. */
export interface StubProblem {
  /** Relative to the stubs directory. */
  readonly file: string;
  /** The stub's name when it is known; none for a problem of the whole file. */
  readonly stub?: string;
  /** A JSON pointer into the file, such as `/2/request/path`; empty for the whole file. */
  readonly path: string;
  readonly message: string;
}

/** The problems of one file, each on a line that says where in the file it is. */
export interface FileProblems {
  readonly file: string;
  readonly lines: readonly string[];
}

/** By file, in the order the files first appear, so a reader mends one file at a time. */
export function problemsByFile(problems: readonly StubProblem[]): FileProblems[] {
  return [...new Set(problems.map((problem) => problem.file))].map((file) => ({
    file,
    lines: problems.filter((problem) => problem.file === file).map(located)
  }));
}

function located(problem: StubProblem): string {
  const stub = problem.stub === undefined ? '' : `[${problem.stub}] `;
  const pointer = problem.path.length === 0 ? '' : `${problem.path}: `;
  return `${stub}${pointer}${problem.message}`;
}
