import { confirm, isCancel, log, select, text } from '@clack/prompts';
import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';
import { FilePath } from '../../types/file/filePath.js';
import {
  MCP_FILE_NAME,
  MCP_TRANSPORTS,
  McpFinding,
  McpServer,
  McpServersFile,
  McpTransport
} from '../../types/plugin/mcp-servers-file.js';
import { PLUGIN_MCP_DOCS_URL } from '../../types/plugin/plugin-config.js';
import { plural } from '../../utils/string-utils.js';
import { format as f } from '../format.js';
import { mcpFindingSentences } from './mcp.js';

export type McpRoute = 'own' | 'create';

export type McpChoice = 'again' | 'without';

export type McpChoiceWithoutFile = McpChoice | 'create';

const WITHOUT_MCP = 'Continue without MCP';

const CREATE_FOR_ME = 'Ask me for the details and create the file for me';

const NO_CREATE_FOR_ME = 'No, ask me for the details and create the file for me';

// A question is followed by what a user new to MCP needs to answer it.
const explained = (question: string, ...lines: string[]) =>
  question + lines.map((line) => f.continuation(f.hint(line))).join('');

export class PluginRecordMcpPrompts {
  public async confirmMcp(): Promise<boolean | undefined> {
    const add = await confirm({
      message: explained(
        `Do you have an existing MCP server you'd like to include in your plugin?`,
        'Bundling your own MCP server with a Context Plugin gives AI assistants additional capabilities,',
        'like making live calls to your API or searching your documentation site.',
        `This step doesn't create an MCP server for you, it only adds servers you already have in the Context Plugin.`
      ),
      initialValue: false
    });

    return isCancel(add) ? undefined : add;
  }

  public serversFound(path: FilePath, count: number) {
    log.info(`Found ${plural(count, 'MCP server')} in ${f.path(path)}.`);
  }

  public fileInvalid(path: FilePath, findings: readonly McpFinding[]) {
    const message = `${f.var(MCP_FILE_NAME)} at ${f.path(path)} cannot be used:`;
    log.warn([message, ...mcpFindingSentences(findings)].join('\n'));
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

  public async selectNextWithoutFile(): Promise<McpChoiceWithoutFile | undefined> {
    const next = await select<McpChoiceWithoutFile>({
      message: 'What next?',
      options: [
        { value: 'again', label: 'Try again' },
        { value: 'create', label: CREATE_FOR_ME },
        { value: 'without', label: WITHOUT_MCP }
      ]
    });

    return isCancel(next) ? undefined : next;
  }

  public async selectRoute(): Promise<McpRoute | undefined> {
    const route = await select<McpRoute>({
      message: explained(
        `Do you have an ${MCP_FILE_NAME} file with your MCP server details?`,
        'This is the file that tools like Cursor and Claude Code use to connect to MCP servers.'
      ),
      options: [
        { value: 'own', label: `Yes, use my ${MCP_FILE_NAME} file` },
        { value: 'create', label: NO_CREATE_FOR_ME }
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

  public async selectWhenPlaced(): Promise<McpChoiceWithoutFile | undefined> {
    const placed = await select<McpChoiceWithoutFile>({
      message: `Is your ${MCP_FILE_NAME} in place?`,
      options: [
        { value: 'again', label: `I've added the file` },
        { value: 'create', label: NO_CREATE_FOR_ME },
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

    const description = await text({
      message: explained(
        'In one line, describe what this server can do and when an AI assistant should use it.',
        'Name what it has access to, such as your API or your docs, the tools it offers, and the tasks it is for.',
        'AI assistants read this description to decide when to call the server.'
      ),
      placeholder: 'Searches the Acme API docs. Use it for questions about endpoints, parameters and errors.',
      validate: (value) => {
        if (!value) return 'A description is required.';
        const problem = McpServersFile.descriptionProblem(value);
        if (problem) return `The description ${problem}.`;
      }
    });
    if (isCancel(description)) return undefined;

    return { name, type, url: url.trim(), description: description.trim() };
  }

  public moreSettingsNote() {
    log.info(`For more settings, edit ${f.var(MCP_FILE_NAME)} afterwards: ${f.link(PLUGIN_MCP_DOCS_URL)}`);
  }

  public async addAnother(configured: string): Promise<boolean | undefined> {
    const another = await confirm({
      message: `MCP server ${f.var(configured)} has been configured. Do you want to add another MCP server?`,
      initialValue: false
    });

    return isCancel(another) ? undefined : another;
  }

  public serversWritten(path: FilePath, count: number) {
    log.info(`Wrote ${plural(count, 'server')} to ${f.path(path)}`);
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

  public mcpDeferred() {
    log.info('Continuing without MCP servers. The next run asks again.');
  }

  public mcpCancelled() {
    log.warn('Exiting without generating a plugin.');
  }
}
