import { err, ok, Result } from 'neverthrow';
import { ConfigFinding, findingSentences } from '../apimatic-config/document.js';
import { LANGUAGES_EXAMPLE, namesNone } from '../apimatic-config/languages-block.js';
import { Language, PORTAL_LANGUAGES } from '../sdk/generate.js';
import { quotedList } from './config/fields.js';
import { PortalSdk } from './portal-sdk.js';

const KNOWN_LANGUAGES: readonly string[] = Object.values(Language);

const SUPPORTED_LANGUAGES: readonly string[] = PORTAL_LANGUAGES;

/** The two ways past a refusal for want of SDK languages: name one, or remove what wants them. */
export const addLanguagesOrRemove = (removed: string): string =>
  `Add one, for example ${LANGUAGES_EXAMPLE}, or remove ${removed} to build a portal without SDKs.`;

const NAMES_NONE = `'languages' names no SDK language. ${addLanguagesOrRemove("'languages'")}`;

/**
 * Read from the top-level `languages` block the plugin commands share; a portal without the block
 * has no SDKs. An entry without a `publishing` record counts: it is a language the project wants
 * and has not published yet.
 */
export class PortalLanguages {
  private constructor(private readonly sdks: readonly PortalSdk[]) {}

  /** `findings` already covers a block or an entry of the wrong shape, so neither is checked here. */
  public static fromBlock(
    block: Record<string, unknown> | undefined,
    findings: readonly ConfigFinding[]
  ): Result<PortalLanguages, string[]> {
    const errors = findingSentences(findings);
    const entries = Object.entries(block ?? {});
    // An empty block is more likely a mistake.
    if (block !== undefined && namesNone(block, findings)) {
      errors.push(NAMES_NONE);
    }
    for (const [key] of entries.filter(([key]) => !SUPPORTED_LANGUAGES.includes(key))) {
      errors.push(
        KNOWN_LANGUAGES.includes(key)
          ? `'languages.${key}' is not available yet; the portal supports ${quotedList(SUPPORTED_LANGUAGES)} today.`
          : `'languages.${key}' is not an SDK language; name one of ${quotedList(SUPPORTED_LANGUAGES, 'or')}.`
      );
    }
    if (errors.length > 0) {
      return err(errors);
    }
    return ok(new PortalLanguages(entries.map(([key, entry]) => PortalSdk.fromEntry(key as Language, entry))));
  }

  /** In the order the block lists them. */
  public listed(): PortalSdk[] {
    return [...this.sdks];
  }
}
