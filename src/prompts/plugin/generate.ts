import { confirm, isCancel, log, multiselect } from '@clack/prompts';
import { Result } from 'neverthrow';
import { ServiceError } from '../../infrastructure/service-error.js';
import { PublishingProfileItem } from '../../types/publish-api/publishing-profile-item.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { FilePath } from '../../types/file/filePath.js';
import { format as f } from '../format.js';
import { noteWrapped, notZippedForUpload, withSpinner } from '../prompt.js';
import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';
import { PluginConfig } from '../../types/plugin-config-context.js';
import { PluginGenerationProblem } from '../../types/plugin/generation-problem.js';
import { MCP_FILE_NAME, McpFinding } from '../../types/plugin/mcp-servers-file.js';
import { PluginMetadata } from '../../types/plugin/plugin-config.js';
import { LANGUAGES_EXAMPLE } from '../../types/apimatic-config/languages-block.js';
import {
  AVAILABLE_LANGUAGES,
  Language,
  languageChoiceLabel,
  languageLabel,
  languagesInProse
} from '../../types/sdk/generate.js';

function describeGenerationProblem(problem: PluginGenerationProblem, sourceDirectory: DirectoryPath): string {
  const configFile = `${f.var(APIMATIC_CONFIG_FILE_NAME)} in ${f.path(sourceDirectory)}`;
  switch (problem.kind) {
    case 'configNotPrepared':
      return problem.failure === 'unreadable'
        ? `${configFile} could not be read. Check that it can be read and try again.`
        : `${configFile} starts with a byte-order mark, which the plugin cannot be generated from, and it could ` +
            `not be rewritten without one. Save the file as UTF-8 without a BOM and try again.`;
    case 'generationFailed':
      return problem.error.errorMessage;
    case 'zipFailed':
      return notZippedForUpload(sourceDirectory, problem.reason);
    case 'unzipFailed':
      return `${ServiceError.InvalidResponse.errorMessage}\n${problem.reason}`;
  }
}

const MCP_SWITCH = 'plugin.resources.mcp.enabled';

const servers = (count: number): string => (count === 1 ? '1 server' : `${count} servers`);

const findingSentences = (findings: readonly McpFinding[]): string[] =>
  findings.map(({ field, problem }) =>
    field === null ? `${f.var(MCP_FILE_NAME)} ${problem}.` : `${f.var(field)} ${problem}.`
  );

export class PluginGeneratePrompts {
  // The spinner covers the service call only; until the save has run there is no path to name.
  public generatePlugin(fn: Promise<Result<NodeJS.ReadableStream, ServiceError>>) {
    return withSpinner('Generating Context Plugin', 'Plugin generated successfully.', 'Plugin Generation failed.', fn);
  }

  /** Advisory, and slow enough to look like a hang without a spinner over it. */
  public checkPublishingProfiles(fn: Promise<Result<PublishingProfileItem[], ServiceError>>) {
    return withSpinner(
      'Checking your publishing profiles',
      'Publishing profiles checked.',
      'Could not check your publishing profiles.',
      fn
    );
  }

  public async overwritePlugin(directory: DirectoryPath): Promise<boolean> {
    const overwrite = await confirm({
      message: `The destination ${f.path(directory)} is not empty, do you want to overwrite?`,
      initialValue: false
    });

    if (isCancel(overwrite)) {
      return false;
    }

    return overwrite;
  }

  public directoryCannotBeSame(directory: DirectoryPath) {
    const message = `The ${f.var('src')} and ${f.var('plugin')} directories must be different. Current value: ${f.path(
      directory
    )}`;
    log.error(message);
  }

  public sourceDirectoryDoesNotExist(directory: DirectoryPath) {
    const message = `The ${f.var('src')} directory does not exist at the provided location: ${f.path(directory)}`;
    log.error(message);
  }

  public pluginDirectoryNotEmpty() {
    log.error('Please enter a different destination folder or remove the existing files and try again.');
  }

  public pluginNotGenerated(problem: PluginGenerationProblem, sourceDirectory: DirectoryPath) {
    log.error(describeGenerationProblem(problem, sourceDirectory));
  }

  public pluginConfigUnreadable(reason: string, path: FilePath) {
    const message =
      `${f.var(APIMATIC_CONFIG_FILE_NAME)} cannot be used: ${reason}. ` + `Fix it at ${f.path(path)} and try again.`;
    log.error(message);
  }

  public setupNeedsTerminal(sourceDirectory: DirectoryPath, config: PluginConfig) {
    const command = `'${f.cmdAlt('apimatic', 'plugin', 'generate')}'`;
    const configFile = `${f.var(APIMATIC_CONFIG_FILE_NAME)} in ${f.path(sourceDirectory)}`;
    if (config.hasMetadata()) {
      log.error(
        `${configFile} names no language the plugin can carry, and there is no terminal to ask which. Add one to ` +
          `its ${f.var('languages')} block, for example ${LANGUAGES_EXAMPLE}, or run ${command} in a terminal.`
      );
      return;
    }
    const [asked, kept] = config.hasRecordedLanguages() ? ['its name', 'it'] : ['its name and languages', 'both'];
    log.error(
      `A project's first plugin asks for ${asked}, and there is no terminal to ask in. Run ${command} in a ` +
        `terminal once; later runs read ${kept} from ${configFile}.`
    );
  }

  public mcpFileMissing(path: FilePath) {
    const message =
      `${f.var(APIMATIC_CONFIG_FILE_NAME)} turns MCP servers on, but ${f.var(MCP_FILE_NAME)} was not found at ` +
      `${f.path(path)}. Add the file, or set ${f.var(MCP_SWITCH)} to false.`;
    log.error(message);
  }

  public mcpFileInvalid(path: FilePath, findings: readonly McpFinding[]) {
    const message = `${f.var(MCP_FILE_NAME)} at ${f.path(path)} cannot be used:`;
    log.error([message, ...findingSentences(findings)].join('\n'));
  }

  // Saying so is the only way the omission is visible, so it is said on every run.
  public mcpIgnored(path: FilePath) {
    const message =
      `${f.var(MCP_FILE_NAME)} at ${f.path(path)} is not included in the plugin. ` +
      `Set ${f.var(MCP_SWITCH)} to true in ${f.var(APIMATIC_CONFIG_FILE_NAME)} to include it.`;
    log.info(message);
  }

  public mcpServersIncluded(count: number) {
    const included = count === 1 ? '1 MCP server' : `${count} MCP servers`;
    log.info(`The plugin includes ${included} from ${f.var(MCP_FILE_NAME)}.`);
  }

  public literalSecrets(fields: readonly string[]) {
    if (fields.length === 0) {
      return;
    }
    const message =
      `These headers hold a literal value, which is published with the plugin. ` +
      `Use ${f.var('${VAR}')} to keep a secret out of it:`;
    log.warn([message, ...fields.map((field) => f.var(field))].join('\n'));
  }

  public configurationRecorded(metadata: PluginMetadata, mcpServers: number | undefined) {
    const mcpLine = mcpServers === undefined ? '' : `MCP: ${f.var(servers(mcpServers))}\n`;
    const message =
      `Plugin ID: ${f.var(metadata.pluginId)}\n` +
      `Plugin Name: ${f.var(metadata.pluginName)}\n` +
      `Version: ${f.var(metadata.pluginVersion)}\n` +
      mcpLine +
      `\nConfiguration saved to: ${f.var(APIMATIC_CONFIG_FILE_NAME)}`;
    noteWrapped(message, 'Plugin Configuration');
  }

  public mcpNotInSelfHostedPlugin() {
    log.warn('The generated plugin does not include your MCP servers. A self-hosted engine does not add them.');
  }

  public mcpNotInPlugin() {
    log.warn('The generated plugin does not include your MCP servers. The service does not support them yet.');
  }

  public recordedLanguagesIncluded(languages: readonly Language[]) {
    if (languages.length === 0) {
      return;
    }
    log.info(
      `The plugin covers ${languagesInProse(languages)}, as ${f.var(APIMATIC_CONFIG_FILE_NAME)} ` +
        `records them. Edit its ${f.var('languages')} block to change that.`
    );
  }

  public async selectLanguages(): Promise<Language[] | undefined> {
    const selected = await multiselect<Language>({
      message: 'Which languages should your plugin include?',
      options: AVAILABLE_LANGUAGES.map((language) => ({ value: language, label: languageChoiceLabel(language) })),
      initialValues: [...AVAILABLE_LANGUAGES],
      required: false
    });

    return isCancel(selected) ? undefined : selected;
  }

  public noLanguagesSelected() {
    log.warn('No languages selected. Exiting without generating a plugin.');
  }

  // Saying so is the only way the omission is visible; their entries are left alone.
  public languagesNotIncluded(languages: readonly string[]) {
    if (languages.length === 0) {
      return;
    }

    const [verb, entries] = languages.length === 1 ? ['is', 'its entry'] : ['are', 'their entries'];
    const names = languages.map((language) => languageLabel(language)).join(', ');

    log.warn(
      `${names} cannot be included in a context plugin and ${verb} left out of this one. ` +
        `${f.var(APIMATIC_CONFIG_FILE_NAME)} keeps ${entries} unchanged.`
    );
  }

  // A recommendation, then a confirm, never a fork; a set-up project, asked nothing, gets the recommendation alone.
  public async confirmLocalPlugin(unattended: boolean): Promise<boolean> {
    log.warn(
      `You have a publishing profile set up.\n` +
        `We recommend publishing your SDK first for a better plugin experience.`
    );
    if (unattended) {
      return true;
    }

    const proceed = await confirm({
      message: 'Do you still want to continue with a local plugin?',
      initialValue: true
    });

    return isCancel(proceed) ? false : proceed;
  }

  public localPluginCancelled() {
    log.warn(
      `Exiting without generating a plugin. Run '${f.cmdAlt('apimatic', 'sdk', 'publish')}' to publish ` +
        `your SDK first.`
    );
  }

  // Only where a profile exists: a user without one cannot act on it.
  public previewOnly() {
    log.warn('Context plugin is preview only.\nFor production, publish your SDK and plugin.');
  }

  // Double quotes, not `f.path`: single quotes are not quoting to `cmd.exe`.
  public installPluginLocally(plugin: DirectoryPath) {
    const quotedPath = `"${plugin.relativeTo(DirectoryPath.workingDirectory())}"`;
    const command = f.cmdAlt('npx', 'context-plugins', 'install', quotedPath);

    log.info(`Run '${command}' to install your plugin.`);
  }
}
