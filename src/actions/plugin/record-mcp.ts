import { McpChoice, PluginRecordMcpPrompts } from '../../prompts/plugin/record-mcp.js';
import { McpRead } from '../../types/plugin/mcp-read.js';
import { McpServer, McpServersFile } from '../../types/plugin/mcp-servers-file.js';
import { ProjectContext } from '../../types/project-context.js';
import { ActionResult } from '../action-result.js';

/** Where the questions have got to: an answer, with the servers the plugin ships if any, or no answer yet. */
type Turn = { ships: McpServersFile | undefined } | 'again' | 'cancelled' | 'failed';

const WITHOUT: Turn = { ships: undefined };

const turnFor = (choice: McpChoice | undefined): Turn => {
  if (choice === undefined) {
    return 'cancelled';
  }
  return choice === 'again' ? 'again' : WITHOUT;
};

/**
 * Asked once per project, whenever `apimatic.json` does not say yet. Nothing is written until the
 * questions end in an answer, and the file goes before the switch: a file without a switch is
 * found by the next run, where a switch without a file would fail every run after it.
 */
export class PluginRecordMcpAction {
  private readonly prompts: PluginRecordMcpPrompts = new PluginRecordMcpPrompts();

  /** Succeeds with the servers the plugin ships, or with none when the answer was no. */
  public readonly execute = async (
    project: ProjectContext,
    found: McpRead
  ): Promise<ActionResult<McpServersFile | undefined>> => {
    const wanted = await this.prompts.confirmMcp();
    if (wanted === undefined) {
      this.prompts.mcpCancelled();
      return ActionResult.cancelled();
    }

    const resources = project.pluginResources();
    let read = found;
    let placing = false;
    let turn: Turn = wanted ? 'again' : WITHOUT;
    while (turn === 'again') {
      turn = await read.match<Promise<Turn>>({
        valid: (_path, file) => {
          this.prompts.serversFound(file.count());
          return Promise.resolve<Turn>({ ships: file });
        },
        invalid: async (path, findings) => {
          this.prompts.fileInvalid(path, findings);
          return turnFor(await this.prompts.selectNext());
        },
        missing: async (path) => {
          if (placing) {
            this.prompts.fileNotFound(path);
            return turnFor(await this.prompts.selectNext());
          }

          const route = await this.prompts.selectRoute();
          if (route === undefined) {
            return 'cancelled';
          }
          if (route === 'own') {
            placing = true;
            this.prompts.placeYourFile(path);
            return turnFor(await this.prompts.selectWhenPlaced());
          }

          const servers: McpServer[] = [];
          let another: boolean | undefined = true;
          while (another) {
            const server = await this.prompts.inputServer(servers.map(({ name }) => name));
            if (server === undefined) {
              return 'cancelled';
            }
            servers.push(server);
            if (servers.length === 1) {
              this.prompts.moreSettingsNote();
            }
            another = await this.prompts.addAnother();
          }
          if (another === undefined) {
            return 'cancelled';
          }

          const created = McpServersFile.from(servers);
          const written = await resources.writeMcpIfAbsent(created);
          if (written.isErr()) {
            if (written.error === 'exists') {
              this.prompts.fileAppeared(path);
            } else {
              this.prompts.fileNotWritten(path);
            }
            return 'failed';
          }
          this.prompts.serversWritten(written.value, created.count());
          return { ships: created };
        }
      });
      if (turn === 'again') {
        read = await resources.readMcp();
      }
    }

    if (turn === 'cancelled') {
      this.prompts.mcpCancelled();
      return ActionResult.cancelled();
    }
    if (turn === 'failed') {
      return ActionResult.failed();
    }

    const recorded = await project.pluginConfig().recordMcp(turn.ships !== undefined);
    if (recorded.isErr()) {
      if (recorded.error === 'unreadable') {
        this.prompts.pluginConfigUnreadable();
      } else {
        this.prompts.pluginConfigNotWritten();
      }
      return ActionResult.failed();
    }

    return ActionResult.success(turn.ships);
  };
}
