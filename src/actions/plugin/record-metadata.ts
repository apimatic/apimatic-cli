import { ApiService } from '../../infrastructure/services/api-service.js';
import { PluginRecordMetadataPrompts } from '../../prompts/plugin/record-metadata.js';
import { SubscriptionInfo } from '../../types/api/account.js';
import { CommandMetadata } from '../../types/common/command-metadata.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { DEFAULT_PLUGIN_VERSION, PluginAuthor, PluginNaming } from '../../types/plugin/plugin-config.js';
import { PluginConfig } from '../../types/plugin-config-context.js';
import { ProjectContext } from '../../types/project-context.js';
import { ActionResult } from '../action-result.js';

/**
 * Suggested in the prompts as an example of the shape each field takes.
 */
const EXAMPLE_NAMING: PluginNaming = {
  pluginId: 'acme-payments',
  pluginName: 'Acme Payments'
};

/**
 * Only `plugin generate` writes the plugin's identity: `sdk publish` records languages and leaves
 * identity alone, so a project can be published from long before anyone decides to build a context
 * plugin.
 */
export class PluginRecordMetadataAction {
  private readonly prompts: PluginRecordMetadataPrompts = new PluginRecordMetadataPrompts();
  private readonly apiService: ApiService = new ApiService();
  private readonly configDir: DirectoryPath;
  private readonly commandMetadata: CommandMetadata;
  private readonly authKey: string | null;

  constructor(configDir: DirectoryPath, commandMetadata: CommandMetadata, authKey: string | null = null) {
    this.configDir = configDir;
    this.commandMetadata = commandMetadata;
    this.authKey = authKey;
  }

  public readonly execute = async (project: ProjectContext): Promise<ActionResult<PluginConfig>> => {
    const input = await this.prompts.inputPluginNaming(EXAMPLE_NAMING);
    if ('cancelled' in input) {
      this.prompts.metadataCancelled(input.cancelled);
      return ActionResult.cancelled();
    }

    const metadata = { ...input.naming, pluginVersion: DEFAULT_PLUGIN_VERSION };
    // No spinner: the account only supplies the author, so the user hears of it only when it is left out.
    const account = await this.apiService.getAccountInfo(this.configDir, this.commandMetadata.shell, this.authKey);
    if (account.isErr()) {
      this.prompts.accountInfoUnavailable();
    }

    const author = account.isOk() ? authorOf(account.value) : undefined;
    const writeResult = await project.pluginConfig().upsertMetadata(metadata, author);
    if (writeResult.isErr()) {
      switch (writeResult.error) {
        case 'unreadable':
          this.prompts.pluginConfigUnreadable();
          return ActionResult.failed();
        case 'unwritable':
          this.prompts.pluginConfigNotWritten();
          return ActionResult.failed();
        default:
          throw writeResult.error satisfies never;
      }
    }

    return ActionResult.success(writeResult.value);
  };
}

function authorOf(account: SubscriptionInfo): PluginAuthor | undefined {
  return account.FullName ? { name: account.FullName, email: account.Email || undefined } : undefined;
}
