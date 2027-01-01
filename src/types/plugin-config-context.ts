import { ok, Result, ResultAsync } from 'neverthrow';
import { ApimaticConfigContext, ApimaticConfigWriteFailure } from './apimatic-config-context.js';
import { ApimaticConfigDocument, ConfigBlockName, findingClause } from './apimatic-config/document.js';
import {
  isPublished,
  languagesOf,
  namesNone,
  PluginLanguageEntry,
  PluginLanguages
} from './apimatic-config/languages-block.js';
import { DirectoryPath } from './file/directoryPath.js';
import { FilePath } from './file/filePath.js';
import {
  DEFAULT_PLUGIN_LICENSE,
  McpSwitch,
  PluginAuthor,
  PluginConfigData,
  PluginIdentityData,
  PluginMetadata
} from './plugin/plugin-config.js';
import { SemVersion } from './publish/version.js';
import { isAvailableLanguage, Language } from './sdk/generate.js';

export type PluginReleaseData = { pluginId: string; version: SemVersion };

export type PluginConfigState =
  | { state: 'missing' }
  | { state: 'unreadable'; reason: string; path: FilePath }
  | PluginConfig;

export class PluginConfig {
  public readonly state = 'present' as const;

  /** What a project without `apimatic.json` has recorded: nothing. */
  public static readonly empty = PluginConfig.create({ languages: {} });

  private constructor(
    private readonly config: PluginConfigData,
    private readonly entries: readonly [Language, PluginLanguages[Language]][],
    private readonly unsupported: readonly string[]
  ) {}

  /** The one place `languages` is sorted into what a plugin can carry and what it cannot. */
  public static create(config: PluginConfigData): PluginConfig {
    const entries: [Language, PluginLanguages[Language]][] = [];
    const unsupported: string[] = [];

    for (const [language, entry] of Object.entries(config.languages)) {
      if (isAvailableLanguage(language)) {
        entries.push([language, entry as PluginLanguages[Language]]);
      } else {
        unsupported.push(language);
      }
    }

    return new PluginConfig(config, entries, unsupported);
  }

  public publishedLanguages(): readonly Language[] {
    return this.entries.filter(([, entry]) => isPublished(entry)).map(([language]) => language);
  }

  /** What `languages` names that a plugin can carry. */
  public recordedLanguages(): readonly Language[] {
    return this.entries.map(([language]) => language);
  }

  public hasRecordedLanguages(): boolean {
    return this.entries.length > 0;
  }

  public unsupportedLanguages(): readonly string[] {
    return this.unsupported;
  }

  // Checked, not trusted: the config arrives through a cast of parsed JSON, so a hand-edited
  // file can hold a number where the type promises a string.
  public hasMetadata(): boolean {
    const isNonBlankString = (value: unknown) => typeof value === 'string' && value.trim() !== '';
    return isNonBlankString(this.config.pluginId) && isNonBlankString(this.config.pluginName);
  }

  public metadata(): PluginMetadata | undefined {
    const { pluginId, pluginName, pluginVersion } = this.config;
    return this.hasMetadata() && pluginId && pluginName && typeof pluginVersion === 'string' && pluginVersion.trim()
      ? { pluginId, pluginName, pluginVersion }
      : undefined;
  }

  /** Not part of being set up: a project that was never asked generates as it always did. */
  public mcp(): McpSwitch {
    const enabled = this.config.resources?.mcp?.enabled;
    if (enabled === undefined) {
      return 'unasked';
    }
    return enabled ? 'on' : 'off';
  }

  /** Nothing is left for `plugin generate` to ask: the identity and the languages are both recorded. */
  public isSetUp(): boolean {
    return this.hasMetadata() && this.hasRecordedLanguages();
  }

  public getRelease(): PluginReleaseData | undefined {
    const pluginId = typeof this.config.pluginId === 'string' ? this.config.pluginId.trim() : '';
    const rawVersion = typeof this.config.pluginVersion === 'string' ? this.config.pluginVersion.trim() : '';
    if (pluginId === '' || rawVersion === '') {
      return undefined;
    }

    return SemVersion.tryCreate(rawVersion).match(
      (version) => ({ pluginId, version }),
      () => undefined
    );
  }
}

export type PluginConfigWriteFailure = ApimaticConfigWriteFailure;

const OWNED_BLOCKS: readonly ConfigBlockName[] = ['plugin', 'languages'];

/**
 * A `languages` block holding what the selection covers plus every entry `keep` speaks for.
 * Existing keys stay in place, so a merge that changes nothing writes nothing.
 */
const recorded = (
  document: ApimaticConfigDocument,
  languages: readonly Language[],
  keep: (language: string, entry: PluginLanguageEntry<Language> | undefined) => boolean
): Record<string, unknown> => {
  const existing = languagesOf(document);
  const covered = new Set<string>(languages);
  const kept = Object.entries(existing).filter(([language, entry]) => covered.has(language) || keep(language, entry));
  const added = languages.filter((language) => !(language in existing)).map((language) => [language, {}]);

  return Object.fromEntries([...kept, ...added]);
};

/** In the user's file a cleared language goes, unless its entry records where an SDK was published. */
const keepsRecord = (language: string, entry: PluginLanguageEntry<Language> | undefined): boolean =>
  !isAvailableLanguage(language) || isPublished(entry);

const isUnavailableLanguage = (language: string): boolean => !isAvailableLanguage(language);

const namesNoLanguage = (document: ApimaticConfigDocument): boolean =>
  namesNone(document.languages(), document.findingsFor('languages'));

const withMetadata = (
  document: ApimaticConfigDocument,
  metadata: PluginMetadata,
  author?: PluginAuthor
): ApimaticConfigDocument => {
  const plugin = (document.plugin() ?? {}) as PluginIdentityData;
  return document.with('plugin', {
    ...plugin,
    pluginId: metadata.pluginId,
    pluginName: metadata.pluginName,
    // Nothing asks for the version, so one already in the file is the user's own.
    pluginVersion: plugin.pluginVersion ?? metadata.pluginVersion,
    ...(!plugin.author && author && { author }),
    license: plugin.license ?? DEFAULT_PLUGIN_LICENSE
  });
};

export class PluginConfigContext {
  private readonly configContext: ApimaticConfigContext;

  constructor(private readonly sourceDirectory: DirectoryPath) {
    this.configContext = new ApimaticConfigContext(this.sourceDirectory);
  }

  public async getPluginConfigState(): Promise<PluginConfigState> {
    const state = await this.configContext.read();
    if (state.state === 'missing') {
      return { state: 'missing' };
    }
    if (state.state === 'unparseable') {
      return { state: 'unreadable', reason: findingClause(state.findings), path: state.path };
    }

    const findings = state.document.findingsFor('root', ...OWNED_BLOCKS);
    if (findings.length > 0) {
      return { state: 'unreadable', reason: findingClause(findings), path: state.path };
    }
    return PluginConfig.create(PluginConfigContext.configOf(state.document));
  }

  public async upsertMetadata(
    metadata: PluginMetadata,
    author?: PluginAuthor
  ): Promise<Result<PluginConfig, PluginConfigWriteFailure>> {
    return await this.merge((document) => withMetadata(document, metadata, author));
  }

  public async recordMcp(enabled: boolean): Promise<Result<PluginConfig, PluginConfigWriteFailure>> {
    return await this.merge((document) => {
      const plugin = (document.plugin() ?? {}) as PluginIdentityData;
      const resources = { ...plugin.resources, mcp: { ...plugin.resources?.mcp, enabled } };
      return document.with('plugin', { ...plugin, resources });
    });
  }

  // Merged against `plugin` alone: a file's `languages` is not what this write could spread or break.
  public async addMetadataIfMissing(metadata: PluginMetadata): Promise<Result<void, PluginConfigWriteFailure>> {
    const state = await this.configContext.read();
    // A file that names no language builds a portal without SDKs, which takes no plugin.
    if (state.state === 'parsed' && (state.document.has('plugin') || namesNoLanguage(state.document))) {
      return ok(undefined);
    }
    const merged = await this.configContext.merge(['plugin'], (document) => withMetadata(document, metadata));
    return merged.map(() => undefined);
  }

  public async languagesMissing(): Promise<boolean> {
    const state = await this.configContext.read();
    return state.state === 'parsed' && namesNoLanguage(state.document);
  }

  // No language removes an empty block instead, as the portal refuses one.
  public async addLanguagesIfMissing(languages: readonly Language[]): Promise<Result<void, PluginConfigWriteFailure>> {
    const merged = await this.configContext.merge(['languages'], (document) => {
      if (!namesNoLanguage(document)) {
        return document;
      }
      return languages.length === 0
        ? document.without('languages')
        : document.with('languages', recorded(document, languages, keepsRecord));
    });
    return merged.map(() => undefined);
  }

  // A published entry survives a cleared checkbox: only `sdk publish` can write that record.
  public async recordLanguages(
    languages: readonly Language[]
  ): Promise<Result<PluginConfig, PluginConfigWriteFailure>> {
    return await this.merge((document) => document.with('languages', recorded(document, languages, keepsRecord)));
  }

  /** Only for the build's copy: `languages` comes to name just what the plugin covers, dropping published entries. */
  public async coverOnly(languages: readonly Language[]): Promise<Result<void, PluginConfigWriteFailure>> {
    const covered = await this.configContext.merge(OWNED_BLOCKS, (document) =>
      document.with('languages', recorded(document, languages, isUnavailableLanguage))
    );

    // The merge writes nothing when it changes nothing, so a mark on the copy can outlive it —
    // and the service reads this file with a parser that will not look past one.
    return await covered.asyncAndThen(() => new ResultAsync(this.configContext.removeByteOrderMark()));
  }

  private async merge(
    apply: (document: ApimaticConfigDocument) => ApimaticConfigDocument
  ): Promise<Result<PluginConfig, PluginConfigWriteFailure>> {
    const merged = await this.configContext.merge(OWNED_BLOCKS, apply);
    return merged.map((document) => PluginConfig.create(PluginConfigContext.configOf(document)));
  }

  private static configOf(document: ApimaticConfigDocument): PluginConfigData {
    return {
      ...(document.plugin() as PluginIdentityData | undefined),
      languages: languagesOf(document)
    };
  }
}
