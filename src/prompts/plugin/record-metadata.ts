import { isCancel, log, text } from '@clack/prompts';
import { PLUGIN_ID_PATTERN, PluginNaming } from '../../types/plugin/plugin-config.js';
import { format as f } from '../format.js';
import { explained } from '../prompt.js';
import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';

/**
 * Which answer was missing, so a caller that abandons the run can say what it was waiting for
 * instead of naming whichever field happens to be asked first.
 */
export type PluginNamingResult = { naming: PluginNaming } | { cancelled: string };

export class PluginRecordMetadataPrompts {
  public metadataCancelled(reason: string) {
    log.warn(`${reason}. Exiting without generating a plugin.`);
  }

  /** Both fields are required: each gets a `placeholder` but no `defaultValue`, so an empty answer re-prompts. */
  public async inputPluginNaming(examples: PluginNaming): Promise<PluginNamingResult> {
    const pluginId = await text({
      message: explained('Enter an ID for your plugin:', 'Developers use this ID to install your plugin.'),
      placeholder: examples.pluginId,
      validate: (value) => {
        if (!value) return 'Plugin ID is required.';
        if (!PLUGIN_ID_PATTERN.test(value))
          return `Plugin ID must be lower-case alphanumeric words separated by single dashes, for example 'acme-payments'.`;
      }
    });
    if (isCancel(pluginId)) return { cancelled: 'A plugin ID is required' };

    const pluginName = await text({
      message: 'Enter a name for your plugin:',
      placeholder: examples.pluginName,
      validate: (value) => {
        if (!value) return 'Plugin name is required.';
      }
    });
    if (isCancel(pluginName)) return { cancelled: 'A plugin name is required' };

    return { naming: { pluginId, pluginName } };
  }

  public accountInfoUnavailable() {
    log.warn(
      `Could not read your subscription info, so the author was left out of ${f.var(APIMATIC_CONFIG_FILE_NAME)}.`
    );
  }

  public pluginConfigUnreadable() {
    const message =
      `${f.var(APIMATIC_CONFIG_FILE_NAME)} could not be read, so its plugin details were not written. ` +
      `Fix it and try again.`;
    log.error(message);
  }

  public pluginConfigNotWritten() {
    log.error(`${f.var(APIMATIC_CONFIG_FILE_NAME)} could not be written, so its plugin details were not saved.`);
  }
}
