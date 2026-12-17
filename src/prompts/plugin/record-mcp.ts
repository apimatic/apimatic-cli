import { confirm, isCancel, log, multiselect, select, text } from '@clack/prompts';
import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';
import { FilePath } from '../../types/file/filePath.js';
import {
  MCP_FILE_NAME,
  MCP_KINDS,
  MCP_TRANSPORTS,
  McpFinding,
  McpKind,
  McpServer,
  McpServersFile,
  McpTransport
} from '../../types/plugin/mcp-servers-file.js';
import { PLUGIN_MCP_DOCS_URL } from '../../types/plugin/plugin-config.js';
import { format as f } from '../format.js';

/** How the user brings their servers in: a file they wrote, or one written from their answers. */
export type McpRoute = 'own' | 'create';

/** What to do about a file that is not there yet, or cannot be used: look again, or go on without it. */
export type McpChoice = 'again' | 'without';

const WITHOUT_MCP = 'Continue without MCP';

const servers = (count: number): string => (count === 1 ? '1 server' : `${count} servers`);

const findingSentences = (findings: readonly McpFinding[]): string[] =>
  findings.map(({ field, problem }) =>
    field === null ? `${MCP_FILE_NAME} ${problem}.` : `${f.var(field)} ${problem}.`
  );

export class PluginRecordMcpPrompts {
  public async confirmMcp(): Promise<boolean | undefined> {
    const add = await confirm({
      message: 'Add MCP servers? (your MCP servers, shipped with the plugin)',
      initialValue: false
    });

    return isCancel(add) ? undefined : add;
  }

  public serversFound(count: number) {
    log.info(`Found ${servers(count)} in ${f.var(MCP_FILE_NAME)}.`);
  }

  public fileInvalid(path: FilePath, findings: readonly McpFinding[]) {
    const message = `${f.var(MCP_FILE_NAME)} at ${f.path(path)} cannot be used:`;
    log.warn([message, ...findingSentences(findings)].join('\n'));
  }

  public fileNotFound(path: FilePath) {
    log.warn(`${f.var(MCP_FILE_NAME)} was not found at ${f.path(path)}`);
  }

  public async selectNext(): Promise<McpChoice | undefined> {
    const next = await select<McpChoice>({
      message: 'What next?',
      options: [
        { value: 'again', label: 'Try again' },
        { value: 'without', label: WITHOUT_MCP }
      ]
    });

    return isCancel(next) ? undefined : next;
  }

  public async selectRoute(): Promise<McpRoute | undefined> {
    const route = await select<McpRoute>({
      message: 'How do you want to add your MCP servers?',
      options: [
        { value: 'own', label: `Use my own ${MCP_FILE_NAME}` },
        { value: 'create', label: 'Create one here' }
      ]
    });

    return isCancel(route) ? undefined : route;
  }

  public placeYourFile(path: FilePath) {
    const message =
      `See the docs to prepare your ${f.var(MCP_FILE_NAME)}: ${f.link(PLUGIN_MCP_DOCS_URL)}\n` +
      `Then add it to: ${f.path(path)}`;
    log.info(message);
  }

  public async selectWhenPlaced(): Promise<McpChoice | undefined> {
    const placed = await select<McpChoice>({
      message: `Is your ${MCP_FILE_NAME} in place?`,
      options: [
        { value: 'again', label: `I've added the file` },
        { value: 'without', label: WITHOUT_MCP }
      ]
    });

    return isCancel(placed) ? undefined : placed;
  }

  // The transport is asked before the URL, whose scheme depends on it.
  public async inputServer(takenNames: readonly string[]): Promise<McpServer | undefined> {
    const name = await text({
      message: 'Server name',
      placeholder: 'acme-docs',
      validate: (value) => {
        if (!value) return 'Server name is required.';
        const problem = McpServersFile.nameProblem(value);
        if (problem) return `Server name ${problem}.`;
        if (takenNames.includes(value)) return `A server named ${f.var(value)} is already added.`;
      }
    });
    if (isCancel(name)) return undefined;

    const type = await select<McpTransport>({
      message: 'Transport',
      options: MCP_TRANSPORTS.map((transport) => ({ value: transport, label: transport }))
    });
    if (isCancel(type)) return undefined;

    const url = await text({
      message: 'Server URL',
      placeholder: type === 'ws' ? 'wss://example.com/mcp' : 'https://example.com/mcp',
      validate: (value) => {
        if (!value) return 'Server URL is required.';
        const problem = McpServersFile.urlProblem(value, type);
        if (problem) return `Server URL ${problem}.`;
      }
    });
    if (isCancel(url)) return undefined;

    const kind = await multiselect<McpKind>({
      message: 'What can agents do with this server? (kind)',
      options: MCP_KINDS.map((value) => ({ value, label: value })),
      required: true
    });
    if (isCancel(kind)) return undefined;

    const description = await text({
      message: 'When should agents use this server? (description, one sentence)',
      validate: (value) => {
        if (!value) return 'A description is required.';
        const problem = McpServersFile.descriptionProblem(value);
        if (problem) return `The description ${problem}.`;
      }
    });
    if (isCancel(description)) return undefined;

    return { name, type, url: url.trim(), kind, description: description.trim() };
  }

  public moreSettingsNote() {
    log.info(`For more settings, edit ${f.var(MCP_FILE_NAME)} afterwards: ${f.link(PLUGIN_MCP_DOCS_URL)}`);
  }

  public async addAnother(): Promise<boolean | undefined> {
    const another = await confirm({ message: 'Add another server?', initialValue: false });

    return isCancel(another) ? undefined : another;
  }

  public serversWritten(path: FilePath, count: number) {
    log.info(`Wrote ${servers(count)} to ${f.path(path)}`);
  }

  public fileNotWritten(path: FilePath) {
    log.error(`${f.var(MCP_FILE_NAME)} could not be written to ${f.path(path)}.`);
  }

  public fileAppeared(path: FilePath) {
    const message =
      `${f.var(MCP_FILE_NAME)} now exists at ${f.path(path)}, so the servers you entered were not written. ` +
      `Run the command again to use it.`;
    log.error(message);
  }

  public pluginConfigUnreadable() {
    const message =
      `${f.var(APIMATIC_CONFIG_FILE_NAME)} could not be read, so your answer was not written. ` +
      `Fix it and try again.`;
    log.error(message);
  }

  public pluginConfigNotWritten() {
    log.error(`${f.var(APIMATIC_CONFIG_FILE_NAME)} could not be written, so your answer was not saved.`);
  }

  public mcpCancelled() {
    log.warn('Exiting without generating a plugin.');
  }
}
