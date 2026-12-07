import { expect } from 'chai';
import sinon from 'sinon';
import hook from '../../src/hooks/self-hosted';

describe('self-hosted hook', () => {
  let error: sinon.SinonStub;

  const run = async (commandId: string, engineUrl?: string) => {
    if (engineUrl) {
      process.env.APIMATIC_ENGINE_URL = engineUrl;
    }
    error = sinon.stub();
    await hook.call({ error } as any, { Command: { id: commandId } } as any);
  };

  afterEach(() => {
    delete process.env.APIMATIC_ENGINE_URL;
  });

  for (const [commandId, typed] of [
    ['sdk:publish', 'apimatic sdk publish'],
    ['publishing:profile:list', 'apimatic publishing profile list']
  ]) {
    it(`stops '${typed}' with a self-hosted engine, naming the command as the user typed it`, async () => {
      await run(commandId, 'http://engine.internal:8080');

      expect(error.calledOnce).to.be.true;
      expect(error.firstCall.args[0]).to.contain(`'${typed}' is not available with a self-hosted engine.`);
      expect(error.firstCall.args[1]).to.deep.equal({ exit: 1 });
    });

    it(`lets '${typed}' through against APIMatic's cloud`, async () => {
      await run(commandId);

      expect(error.called).to.be.false;
    });
  }

  it('lets a generation command through with a self-hosted engine', async () => {
    await run('sdk:generate', 'http://engine.internal:8080');

    expect(error.called).to.be.false;
  });
});
