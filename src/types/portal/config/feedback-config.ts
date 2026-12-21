import { err, ok, Result } from 'neverthrow';
import { isJsonObject } from '../../../utils/json-utils.js';
import { allOf, nonEmptyString, Parsed, required, unknownKeys } from './fields.js';

export interface PortalFeedback {
  /** What each page asks at its end, above a Yes and a No. */
  question: string;
}

const QUESTION = 'Was this page helpful?';

/** Whether each page ends with a question for its reader, and in which words. */
export class FeedbackConfig {
  private constructor(
    /** Null when the block turns the question off. */
    private readonly question: string | null,
    private readonly written: boolean
  ) {}

  public static readonly defaults = new FeedbackConfig(QUESTION, false);

  public static parse(value: unknown, path: string): Parsed<FeedbackConfig> {
    if (value === undefined) {
      return ok(FeedbackConfig.defaults);
    }
    if (value === false) {
      return ok(new FeedbackConfig(null, false));
    }
    // No `true` and no `enabled`: the question is on wherever its answers have somewhere to go.
    if (!isJsonObject(value)) {
      return err([`'${path}' must be false, or a JSON object with 'question'.`]);
    }
    return allOf(
      unknownKeys(value, ['question'], path),
      Result.combineWithAllErrors([required(value.question, `${path}.question`, nonEmptyString)])
    ).map(([question]) => new FeedbackConfig(question, true));
  }

  /** Whether the block words the question itself, which asks for it outright. */
  public isWritten(): boolean {
    return this.written;
  }

  public identity(): PortalFeedback | null {
    return this.question === null ? null : { question: this.question };
  }
}
