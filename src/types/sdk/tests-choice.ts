import { hasTests, Language } from './generate.js';

/** Said by both the flag's help and the guided question, since a guided run never shows the help. */
export const EARLIER_TESTS_REMOVED = 'Without it, tests generated earlier are removed.';

/** Whether a run generates the SDK's tests project: asked for, and offered for the language. */
export class TestsChoice {
  private constructor(private readonly asked: boolean, private readonly offered: boolean) {}

  /** `asked` is the flag, or the guided answer. */
  public static for(language: Language, asked: boolean): TestsChoice {
    return new TestsChoice(asked, hasTests(language));
  }

  /** What the generator is sent, and what the publishing summary shows. */
  public generated(): boolean {
    return this.asked && this.offered;
  }

  /** Asked for a language without tests: the run warns and generates the SDK alone. */
  public unavailable(): boolean {
    return this.asked && !this.offered;
  }
}
