import { defaultStability, Language, Stability, stabilityLevelsFor } from './generate.js';

/** The level a run generates at, and whether the caller named it or took what the language offers. */
export class StabilityChoice {
  private constructor(private readonly level: Stability, private readonly chosen: boolean) {}

  /** An absent flag is not a level: what the language offers first is what an unasked run sends. */
  public static for(language: Language, flagValue: string | undefined): StabilityChoice {
    return flagValue === undefined
      ? new StabilityChoice(defaultStability(language), false)
      : new StabilityChoice(flagValue as Stability, true);
  }

  /** A guided run asks only when the language offers more than one level; the only level is no choice. */
  public static fromAnswer(language: Language, level: Stability): StabilityChoice {
    return new StabilityChoice(level, stabilityLevelsFor(language).length > 1);
  }

  public stabilityLevel(): Stability {
    return this.level;
  }

  /** The publishing summary names the level only when it was asked for. */
  public chosenLevel(): Stability | undefined {
    return this.chosen ? this.level : undefined;
  }
}
