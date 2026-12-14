import { expect } from 'chai';
import fs from 'node:fs';
import sinon from 'sinon';
import hook from '../../src/hooks/self-hosted.js';
import { envInfo } from '../../src/infrastructure/env-info.js';
import { withoutEnvironment } from '../helpers/environment.js';

describe('self-hosted hook', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');
  let error: sinon.SinonStub;

  const run = async (commandId: string) => {
    error = sinon.stub();
    const config = { bin: 'apimatic', topicSeparator: ' ' };
    await hook.call({ config, error } as any, { Command: { id: commandId } } as any);
  };

  const publishingReason =
    'A self-hosted engine does not publish SDKs. ' +
    "Publish them with each language's own tools, such as npm publish or dotnet nuget push.";

  for (const [commandId, typed, reason] of [
    ['sdk:publish', 'apimatic sdk publish', publishingReason],
    ['publishing:profile:list', 'apimatic publishing profile list', publishingReason],
    [
      'api:transform',
      'apimatic api transform',
      'A self-hosted engine does not transform specs. ' +
        'To transform one, unset APIMATIC_ENGINE_URL, log in to the APIMatic platform, and run this command again.'
    ]
  ]) {
    it(`stops '${typed}' with a self-hosted engine, naming the command as the user typed it`, async () => {
      engineUrl.set('http://engine.internal:8080');

      await run(commandId);

      expect(error.calledOnce).to.be.true;
      expect(error.firstCall.args).to.deep.equal([
        `'${typed}' is not available while APIMATIC_ENGINE_URL points the CLI at a self-hosted engine. ${reason}`,
        { exit: 1 }
      ]);
    });

    it(`lets '${typed}' through on the APIMatic platform`, async () => {
      await run(commandId);

      expect(error.called).to.be.false;
    });

    // A renamed command would otherwise leave the hook stopping an id that no longer runs.
    it(`'${typed}' is a command of the CLI`, () => {
      const source = `${envInfo.packageRoot()}/src/commands/${commandId.replaceAll(':', '/')}.ts`;

      expect(fs.existsSync(source)).to.be.true;
    });
  }

  it('lets a generation command through with a self-hosted engine', async () => {
    engineUrl.set('http://engine.internal:8080');

    await run('sdk:generate');

    expect(error.called).to.be.false;
  });

  // A value the CLI cannot call would otherwise surface as an unrelated error from the first request.
  it('stops every command when APIMATIC_ENGINE_URL is not an address the CLI can use, without printing it', async () => {
    engineUrl.set('user:secret@engine.internal:8080');

    await run('sdk:generate');

    expect(error.calledOnce).to.be.true;
    expect(error.firstCall.args).to.deep.equal([
      'APIMATIC_ENGINE_URL is not an address the CLI can use. ' +
        "Set it to your engine's http or https URL, such as http://engine.example.com:8080, " +
        'with no username or password in it.',
      { exit: 1 }
    ]);
  });

  it('stops a platform-only command once, with the unusable-URL message, when APIMATIC_ENGINE_URL is unusable', async () => {
    engineUrl.set('ftp://engine.internal');

    await run('sdk:publish');

    expect(error.calledOnce).to.be.true;
    expect(error.firstCall.args[0]).to.match(/^APIMATIC_ENGINE_URL is not an address the CLI can use\. /);
  });

  it('is registered to run before every command', () => {
    const manifest = JSON.parse(fs.readFileSync(`${envInfo.packageRoot()}/package.json`, 'utf8'));

    expect(manifest.oclif.hooks.prerun).to.equal('./lib/hooks/self-hosted');
  });
});
