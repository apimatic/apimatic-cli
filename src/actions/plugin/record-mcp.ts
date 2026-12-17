import { McpChoice, PluginRecordMcpPrompts } from '../../prompts/plugin/record-mcp.js';
import { PluginConfigWriteFailure } from '../../types/plugin-config-context.js';
import { McpWriteFailure } from '../../types/plugin-resources-context.js';
import { McpRead } from '../../types/plugin/mcp-read.js';
import { McpServer, McpServersFile } from '../../types/plugin/mcp-servers-file.js';
import { ProjectContext } from '../../types/project-context.js';
import { ActionResult } from '../action-result.js';

type Turn = { ships: McpServersFile | undefined } | 'again' | 'cancelled' | 'failed';

const WITHOUT: Turn = { ships: undefined };

const turnFor = (choice: McpChoice | undefined): Turn => {
  if (choice === undefined) {
    return 'cancelled';
  }
  return choice === 'again' ? 'again' : WITHOUT;
};

/** The file is written before the switch: a switch without a file would fail every run after it. */
export class PluginRecordMcpAction {
  private readonly prompts: PluginRecordMcpPrompts = new PluginRecordMcpPrompts();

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
            const report: Record<McpWriteFailure, () => void> = {
              exists: () => this.prompts.fileAppeared(path),
              unwritable: () => this.prompts.fileNotWritten(path)
            };
            report[written.error]();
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
      const report: Record<PluginConfigWriteFailure, () => void> = {
        unreadable: () => this.prompts.pluginConfigUnreadable(),
        unwritable: () => this.prompts.pluginConfigNotWritten()
      };
      report[recorded.error]();
      return ActionResult.failed();
    }

    return ActionResult.success(turn.ships);
  };
}
