import { err, ok, Result } from 'neverthrow';
import { isJsonObject } from '../../../utils/json-utils.js';
import { allOf, nonEmptyString, Parsed, required, unknownKeys } from './fields.js';

export interface PortalFeedback {
  /** What each page asks at its end, above a Yes and a No. */
  question: string;
  /** The most characters a reader's comment may hold. */
  maxLength: number;
}

const QUESTION = 'Was this page helpful?';

/** The longest comment a portal takes, and the limit where the block sets none. */
const LONGEST_COMMENT = 750;

/** Whether each page ends with a question for its reader, in which words, and how long a comment it takes. */
export class FeedbackConfig {
  private constructor(
    /** 'default' where the block is left out, 'off' where it is `false`, and otherwise the question as the block words it. */
    private readonly setting: 'default' | 'off' | PortalFeedback
  ) {}

  public static readonly defaults = new FeedbackConfig('default');

  public static parse(value: unknown, path: string): Parsed<FeedbackConfig> {
    if (value === undefined) {
      return ok(FeedbackConfig.defaults);
    }
    if (value === false) {
      return ok(new FeedbackConfig('off'));
    }
    // No `true` and no `enabled`: the question is on wherever its answers have somewhere to go.
    if (!isJsonObject(value)) {
      return err([`'${path}' must be false, or a JSON object with 'question'.`]);
    }
    return allOf(
      unknownKeys(value, ['question', 'maxLength'], path),
      Result.combineWithAllErrors([
        required(value.question, `${path}.question`, nonEmptyString),
        commentLength(value.maxLength, `${path}.maxLength`)
      ])
    ).map(([question, maxLength]) => new FeedbackConfig({ question, maxLength }));
  }

  /** Whether the block words the question itself, which asks for it outright. */
  public isWritten(): boolean {
    return this.setting !== 'default' && this.setting !== 'off';
  }

  public identity(): PortalFeedback | null {
    if (this.setting === 'off') {
      return null;
    }
    return this.setting === 'default' ? { question: QUESTION, maxLength: LONGEST_COMMENT } : this.setting;
  }
}

function commentLength(value: unknown, path: string): Parsed<number> {
  if (value === undefined) {
    return ok(LONGEST_COMMENT);
  }
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= LONGEST_COMMENT
    ? ok(value)
    : err([`'${path}' must be a whole number from 1 to ${LONGEST_COMMENT}.`]);
}
