import { McpChoice, PluginRecordMcpPrompts } from '../../prompts/plugin/record-mcp.js';
import { FilePath } from '../../types/file/filePath.js';
import { PluginResourcesContext } from '../../types/plugin-resources-context.js';
import { McpAnswer } from '../../types/plugin/mcp-decision.js';
import { McpServer, McpServersFile } from '../../types/plugin/mcp-servers-file.js';
import { ProjectContext } from '../../types/project-context.js';
import { ActionResult } from '../action-result.js';

type Turn = McpAnswer | { kind: 'again' } | { kind: 'cancelled' } | { kind: 'failed' };

const AGAIN: Turn = { kind: 'again' };
const CANCELLED: Turn = { kind: 'cancelled' };
const FAILED: Turn = { kind: 'failed' };

// Going on without a file after a yes is not a no: nothing is recorded, so the next run asks again.
const turnFor = (choice: McpChoice | undefined): Turn => {
  if (choice === undefined) {
    return CANCELLED;
  }
  return choice === 'again' ? AGAIN : { kind: 'deferred' };
};

/** The file is written before the switch: a switch without a file would fail every run after it. */
export class PluginRecordMcpAction {
  private readonly prompts: PluginRecordMcpPrompts = new PluginRecordMcpPrompts();

  public readonly execute = async (project: ProjectContext): Promise<ActionResult<McpAnswer>> => {
    const wanted = await this.prompts.confirmMcp();
    if (wanted === undefined) {
      this.prompts.mcpCancelled();
      return ActionResult.cancelled();
    }

    const resources = project.pluginResources();
    let placing = false;
    let turn: Turn = wanted ? AGAIN : { kind: 'declined' };
    while (turn.kind === 'again') {
      // Read after the yes, and after each wait: the file may have been added or mended since the run began.
      const read = await resources.readMcp();
      turn = await read.match<Promise<Turn>>({
        valid: (path, file) => {
          this.prompts.serversFound(path, file.count());
          return Promise.resolve<Turn>({ kind: 'added', file });
        },
        invalid: async (path, findings) => {
          this.prompts.fileInvalid(path, findings);
          return turnFor(await this.prompts.selectNext());
        },
        missing: async (path) => {
          if (placing) {
            this.prompts.fileNotFound(path);
            const next = await this.prompts.selectNextWithoutFile();
            return next === 'create' ? this.createHere(resources, path) : turnFor(next);
          }

          const route = await this.prompts.selectRoute();
          if (route === undefined) {
            return CANCELLED;
          }
          if (route === 'own') {
            placing = true;
            this.prompts.placeYourFile(path);
            return turnFor(await this.prompts.selectWhenPlaced());
          }

          return this.createHere(resources, path);
        }
      });
    }

    if (turn.kind === 'cancelled') {
      this.prompts.mcpCancelled();
      return ActionResult.cancelled();
    }
    if (turn.kind === 'failed') {
      return ActionResult.failed();
    }
    if (turn.kind === 'deferred') {
      this.prompts.mcpDeferred();
      return ActionResult.success(turn);
    }

    const recorded = await project.pluginConfig().recordMcp(turn.kind === 'added');
    if (recorded.isErr()) {
      switch (recorded.error) {
        case 'unreadable':
          this.prompts.pluginConfigUnreadable();
          return ActionResult.failed();
        case 'unwritable':
          this.prompts.pluginConfigNotWritten();
          return ActionResult.failed();
        default:
          throw recorded.error satisfies never;
      }
    }

    return ActionResult.success(turn);
  };

  private readonly createHere = async (resources: PluginResourcesContext, path: FilePath): Promise<Turn> => {
    const servers: McpServer[] = [];
    let another: boolean | undefined = true;
    while (another) {
      const server = await this.prompts.inputServer(servers.map(({ name }) => name));
      if (server === undefined) {
        return CANCELLED;
      }
      servers.push(server);
      if (servers.length === 1) {
        this.prompts.moreSettingsNote();
      }
      another = await this.prompts.addAnother();
    }
    if (another === undefined) {
      return CANCELLED;
    }

    const created = McpServersFile.from(servers);
    const written = await resources.writeMcpIfAbsent(created);
    if (written.isErr()) {
      switch (written.error) {
        case 'exists':
          this.prompts.fileAppeared(path);
          return FAILED;
        case 'unwritable':
          this.prompts.fileNotWritten(path);
          return FAILED;
        default:
          throw written.error satisfies never;
      }
    }
    this.prompts.serversWritten(written.value, created.count());
    return { kind: 'added', file: created };
  };
}
