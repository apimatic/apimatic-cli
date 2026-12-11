import { Hook, toConfiguredId } from '@oclif/core';
import { envInfo } from '../infrastructure/env-info.js';

const publishingReason =
  'A self-hosted engine does not publish SDKs. ' +
  "Publish them with each language's own tools, such as npm publish or dotnet nuget push.";

const platformOnlyCommands = new Map([
  ['sdk:publish', publishingReason],
  ['publishing:profile:list', publishingReason],
  [
    'api:transform',
    'A self-hosted engine does not transform specs. ' +
      'To transform one, unset APIMATIC_ENGINE_URL, log in to the APIMatic platform, and run this command again.'
  ]
]);

const hook: Hook.Prerun = async function ({ Command }) {
  if (!envInfo.isSelfHosted()) {
    return;
  }

  if (envInfo.selfHostedEngineUrl() === undefined) {
    // The value is left out: a mistyped one can hold a password, and this message lands in pipeline logs.
    this.error(
      'APIMATIC_ENGINE_URL is not an address the CLI can use. ' +
        "Set it to your engine's http or https URL, such as http://engine.example.com:8080, " +
        'with no username or password in it.',
      { exit: 1 }
    );
  }

  const reason = platformOnlyCommands.get(Command.id);
  if (reason !== undefined) {
    const typed = `${this.config.bin} ${toConfiguredId(Command.id, this.config)}`;
    this.error(
      `'${typed}' is not available while APIMATIC_ENGINE_URL points the CLI at a self-hosted engine. ${reason}`,
      { exit: 1 }
    );
  }
};

export default hook;
