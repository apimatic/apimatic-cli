import { Hook } from '@oclif/core';
import { envInfo } from '../infrastructure/env-info.js';

const publishingCommands = new Set(['sdk:publish', 'publishing:profile:list']);

// Publishing runs on APIMatic's cloud only, so with a self-hosted engine these commands have nothing to call.
const hook: Hook.Prerun = async function ({ Command }) {
  if (envInfo.selfHostedEngineUrl() && publishingCommands.has(Command.id)) {
    this.error(
      `'apimatic ${Command.id.replaceAll(':', ' ')}' is not available with a self-hosted engine. ` +
        "Publish your SDKs with each language's own tools, such as npm publish or dotnet nuget push.",
      { exit: 1 }
    );
  }
};

export default hook;
