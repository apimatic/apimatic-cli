import { Flags } from '@oclif/core';
import { LANGUAGES_WITH_TESTS, languagesInProse } from './sdk/generate.js';
import { EARLIER_TESTS_REMOVED } from './sdk/tests-choice.js';

export class FlagsProvider {
  private static readonly inputFlagName: string = 'input' as const;
  private static readonly inputFlagOptions = {
    char: 'i',
    description:
      "[default: ./] path to the parent directory containing the 'src' directory, which includes API specifications and configuration files."
  } as const;

  public static readonly nonEmpty = async (value: string): Promise<string> => {
    if (value.trim() === '') {
      throw new Error('The value is empty. Give a value, or leave the flag out.');
    }
    return value;
  };

  // Common folder flag group
  public static input = {
    [FlagsProvider.inputFlagName]: Flags.string(FlagsProvider.inputFlagOptions)
  };

  public static nonEmptyInput = {
    [FlagsProvider.inputFlagName]: Flags.string({ ...FlagsProvider.inputFlagOptions, parse: FlagsProvider.nonEmpty })
  };

  public static destination(artifact: string, artifactName: string) {
    return {
      destination: Flags.string({
        char: 'd',
        description: `[default: <${FlagsProvider.inputFlagName}>/${artifact}] path where the ${artifactName} will be generated.`
      })
    };
  }

  public static readonly noAnalytics = {
    'no-analytics': Flags.boolean({
      default: false,
      description:
        "leave out the tags set in 'portal.insights.analytics', the feedback question on each page, and each script in 'portal.scripts' whose category is 'analytics' or 'marketing', and send no events to the scripts that stay."
    })
  };

  // Auth key group
  public static authKey = {
    'auth-key': Flags.string({
      char: 'k',
      description: 'override current authentication state with an authentication key.'
    })
  };

  private static forceWith(description: string) {
    return {
      force: Flags.boolean({
        char: 'f',
        default: false,
        description
      })
    };
  }

  public static readonly force = FlagsProvider.forceWith('overwrite changes without asking for user consent.');

  /** For the SDK commands, whose runs keep edits and ask before writing over them. */
  public static readonly sdkForce = FlagsProvider.forceWith(
    "Never ask. Conflicts are resolved using the generator's changes, and an SDK that can't be merged is replaced, with a warning."
  );

  public static readonly includeTests = {
    'include-tests': Flags.boolean({
      default: false,
      description: `Also generate the SDK's tests project. Available for ${languagesInProse(
        LANGUAGES_WITH_TESTS
      )} only. ${EARLIER_TESTS_REMOVED}`
    })
  };
}
