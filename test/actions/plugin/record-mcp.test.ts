import fs from 'node:fs';
import os from 'node:os';
import * as path from 'path';
import fsExtra from 'fs-extra';
import sinon from 'sinon';
import { expect } from 'chai';
import { PluginRecordMcpAction } from '../../../src/actions/plugin/record-mcp.js';
import { FileService } from '../../../src/infrastructure/file-service.js';
import { PluginRecordMcpPrompts } from '../../../src/prompts/plugin/record-mcp.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { McpAnswer } from '../../../src/types/plugin/mcp-decision.js';
import { McpServer } from '../../../src/types/plugin/mcp-servers-file.js';
import { ProjectContext } from '../../../src/types/project-context.js';

describe('PluginRecordMcpAction', () => {
  let root: string;
  let sourceDirectory: string;
  let prompts: sinon.SinonStubbedInstance<PluginRecordMcpPrompts>;

  const PLUGIN = { pluginId: 'acme-payments', pluginName: 'Acme Payments', pluginVersion: '0.1.0' };

  const DOCS: McpServer = {
    name: 'acme-docs',
    type: 'http',
    url: 'https://docs.acme.com/mcp',
    description: 'Search the Acme guides.'
  };
  const API: McpServer = { ...DOCS, name: 'acme-api', url: 'https://api.acme.com/mcp' };

  const VALID = {
    mcpServers: {
      'acme-docs': { type: 'http', url: 'https://docs.acme.com/mcp', description: 'Guides.' }
    }
  };

  const configPath = () => path.join(sourceDirectory, 'apimatic.json');
  const mcpPath = () => path.join(sourceDirectory, 'plugin-resources', 'mcp', 'mcp.json');
  const writtenResources = () => fsExtra.readJsonSync(configPath()).plugin.resources;
  const placeFile = (contents: object | string) =>
    fsExtra.outputFile(mcpPath(), typeof contents === 'string' ? contents : JSON.stringify(contents));

  const project = () => ProjectContext.in(new DirectoryPath(path.dirname(sourceDirectory)));

  const execute = async () => new PluginRecordMcpAction().execute(project());
  const untouchedConfig = () => expect(fsExtra.readJsonSync(configPath()).plugin).to.deep.equal(PLUGIN);
  const serversAdded = (answer: McpAnswer) => (answer.kind === 'added' ? answer.file.count() : undefined);
  const foundOnce = (count: number) => {
    expect(prompts.serversFound.calledOnce).to.be.true;
    expect(prompts.serversFound.firstCall.args[0].toString()).to.equal(mcpPath());
    expect(prompts.serversFound.firstCall.args[1]).to.equal(count);
  };

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-mcp-'));
    sourceDirectory = path.join(root, 'acme-payments', 'src');
    await fsExtra.outputJson(configPath(), { plugin: PLUGIN, languages: { csharp: {} } });

    prompts = sinon.stub(PluginRecordMcpPrompts.prototype);
    prompts.confirmMcp.resolves(true);
  });

  afterEach(async () => {
    sinon.restore();
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe('a no', () => {
    it('is recorded, so the project is not asked again, and nothing else is asked', async () => {
      prompts.confirmMcp.resolves(false);

      const result = await execute();

      expect(result.isSuccess()).to.be.true;
      expect(result.getValue()).to.deep.equal({ kind: 'declined' });
      expect(writtenResources()).to.deep.equal({ mcp: { enabled: false } });
      expect(prompts.selectRoute.called).to.be.false;
    });

    it('leaves the identity and the languages as they were', async () => {
      prompts.confirmMcp.resolves(false);

      await execute();

      expect(fsExtra.readJsonSync(configPath())).to.deep.equal({
        plugin: { ...PLUGIN, resources: { mcp: { enabled: false } } },
        languages: { csharp: {} }
      });
    });
  });

  describe('a file already in place', () => {
    it('is used as it is, without asking how to add the servers', async () => {
      await placeFile(VALID);

      const result = await execute();

      expect(serversAdded(result.getValue())).to.equal(1);
      foundOnce(1);
      expect(prompts.selectRoute.called).to.be.false;
      expect(writtenResources()).to.deep.equal({ mcp: { enabled: true } });
    });

    // The file is looked for after the yes, so one added while an earlier question was open is found.
    it('is found when it was added while the question was open', async () => {
      prompts.confirmMcp.callsFake(async () => {
        await placeFile(VALID);
        return true;
      });

      const result = await execute();

      expect(serversAdded(result.getValue())).to.equal(1);
      expect(prompts.selectRoute.called).to.be.false;
    });

    it('is reported when it cannot be used, and read again once it is fixed', async () => {
      await placeFile('{ not json');
      prompts.selectNext.callsFake(async () => {
        await placeFile(VALID);
        return 'again';
      });

      const result = await execute();

      expect(prompts.fileInvalid.calledOnce).to.be.true;
      expect(prompts.fileInvalid.firstCall.args[1]).to.deep.equal([{ field: null, problem: 'is not valid JSON' }]);
      expect(prompts.selectRoute.called).to.be.false;
      expect(serversAdded(result.getValue())).to.equal(1);
      expect(writtenResources()).to.deep.equal({ mcp: { enabled: true } });
    });

    it('asks again each time it still cannot be used', async () => {
      await placeFile('{ not json');
      prompts.selectNext
        .onFirstCall()
        .resolves('again')
        .onSecondCall()
        .resolves('again')
        .onThirdCall()
        .resolves('without');

      await execute();

      expect(prompts.fileInvalid.callCount).to.equal(3);
      untouchedConfig();
    });

    // A yes given up on is not a no: recording one would stop the question from ever coming back.
    it('is left alone, and no answer recorded, when the user goes on without it', async () => {
      await placeFile('{ not json');
      prompts.selectNext.resolves('without');

      const result = await execute();

      expect(result.isSuccess()).to.be.true;
      expect(result.getValue()).to.deep.equal({ kind: 'deferred' });
      expect(prompts.mcpDeferred.calledOnce).to.be.true;
      expect(fsExtra.readFileSync(mcpPath(), 'utf-8')).to.equal('{ not json');
      untouchedConfig();
    });
  });

  describe('my own file', () => {
    beforeEach(() => prompts.selectRoute.resolves('own'));

    it('is shown where to go, then read once it is there', async () => {
      prompts.selectWhenPlaced.callsFake(async () => {
        await placeFile(VALID);
        return 'again';
      });

      const result = await execute();

      expect(prompts.placeYourFile.firstCall.args[0].toString()).to.equal(mcpPath());
      foundOnce(1);
      expect(serversAdded(result.getValue())).to.equal(1);
      expect(writtenResources()).to.deep.equal({ mcp: { enabled: true } });
    });

    it('says so when the file is still not there, without asking how to add the servers again', async () => {
      prompts.selectWhenPlaced.resolves('again');
      prompts.selectNextWithoutFile.resolves('without');

      await execute();

      expect(prompts.fileNotFound.calledOnce).to.be.true;
      expect(prompts.selectRoute.calledOnce).to.be.true;
      expect(prompts.placeYourFile.calledOnce).to.be.true;
      untouchedConfig();
    });

    it('is looked for again when the user says it is there now', async () => {
      prompts.selectWhenPlaced.resolves('again');
      prompts.selectNextWithoutFile.callsFake(async () => {
        await placeFile(VALID);
        return 'again';
      });

      const result = await execute();

      expect(serversAdded(result.getValue())).to.equal(1);
      expect(writtenResources()).to.deep.equal({ mcp: { enabled: true } });
    });

    // A user who has no file after all is not left with giving up as the only way on.
    it('can be dropped for entering the servers here, while the file is still not there', async () => {
      prompts.selectWhenPlaced.resolves('again');
      prompts.selectNextWithoutFile.resolves('create');
      prompts.inputServer.resolves(DOCS);
      prompts.addAnother.resolves(false);

      const result = await execute();

      expect(serversAdded(result.getValue())).to.equal(1);
      expect(prompts.selectRoute.calledOnce).to.be.true;
      expect(prompts.serversWritten.firstCall.args[0].toString()).to.equal(mcpPath());
      expect(fsExtra.readJsonSync(mcpPath()).mcpServers).to.have.keys(['acme-docs']);
      expect(writtenResources()).to.deep.equal({ mcp: { enabled: true } });
    });

    it('can be dropped for entering the servers here, before the file is looked for', async () => {
      prompts.selectWhenPlaced.resolves('create');
      prompts.inputServer.resolves(DOCS);
      prompts.addAnother.resolves(false);

      const result = await execute();

      expect(serversAdded(result.getValue())).to.equal(1);
      expect(prompts.fileNotFound.called).to.be.false;
      expect(fsExtra.readJsonSync(mcpPath()).mcpServers).to.have.keys(['acme-docs']);
      expect(writtenResources()).to.deep.equal({ mcp: { enabled: true } });
    });

    it('can be given up on before the file is looked for', async () => {
      prompts.selectWhenPlaced.resolves('without');

      const result = await execute();

      expect(result.isSuccess()).to.be.true;
      expect(prompts.fileNotFound.called).to.be.false;
      expect(prompts.mcpDeferred.calledOnce).to.be.true;
      untouchedConfig();
    });
  });

  describe('create one here', () => {
    beforeEach(() => prompts.selectRoute.resolves('create'));

    it('writes the servers entered, then turns the switch on', async () => {
      prompts.inputServer.onFirstCall().resolves(DOCS).onSecondCall().resolves(API);
      prompts.addAnother.onFirstCall().resolves(true).onSecondCall().resolves(false);

      const result = await execute();

      expect(serversAdded(result.getValue())).to.equal(2);
      expect(fsExtra.readJsonSync(mcpPath())).to.deep.equal({
        mcpServers: {
          'acme-docs': { type: 'http', url: 'https://docs.acme.com/mcp', description: DOCS.description },
          'acme-api': { type: 'http', url: 'https://api.acme.com/mcp', description: DOCS.description }
        }
      });
      expect(prompts.serversWritten.firstCall.args[0].toString()).to.equal(mcpPath());
      expect(prompts.serversWritten.firstCall.args[1]).to.equal(2);
      expect(writtenResources()).to.deep.equal({ mcp: { enabled: true } });
    });

    it('hands each server the names already taken', async () => {
      prompts.inputServer.onFirstCall().resolves(DOCS).onSecondCall().resolves(API);
      prompts.addAnother.onFirstCall().resolves(true).onSecondCall().resolves(false);

      await execute();

      expect(prompts.inputServer.firstCall.args[0]).to.deep.equal([]);
      expect(prompts.inputServer.secondCall.args[0]).to.deep.equal(['acme-docs']);
    });

    it('names the server just entered when it offers another', async () => {
      prompts.inputServer.onFirstCall().resolves(DOCS).onSecondCall().resolves(API);
      prompts.addAnother.onFirstCall().resolves(true).onSecondCall().resolves(false);

      await execute();

      expect(prompts.addAnother.firstCall.args[0]).to.equal('acme-docs');
      expect(prompts.addAnother.secondCall.args[0]).to.equal('acme-api');
    });

    it('points at the other settings once, after it says the servers were written', async () => {
      prompts.inputServer.onFirstCall().resolves(DOCS).onSecondCall().resolves(API);
      prompts.addAnother.onFirstCall().resolves(true).onSecondCall().resolves(false);

      await execute();

      expect(prompts.moreSettingsNote.calledOnce).to.be.true;
      expect(prompts.moreSettingsNote.calledAfter(prompts.serversWritten)).to.be.true;
    });

    // The file goes first: a file without a switch is found by the next run, the reverse fails every run.
    it('writes the file before the switch', async () => {
      prompts.inputServer.resolves(DOCS);
      prompts.addAnother.resolves(false);
      const replaceContents = sinon.spy(FileService.prototype, 'replaceContents');

      await execute();

      expect(replaceContents.firstCall.args[0].toString()).to.equal(mcpPath());
      expect(replaceContents.secondCall.args[0].toString()).to.equal(configPath());
    });

    it('never writes over a file that appeared while the servers were typed in', async () => {
      prompts.inputServer.callsFake(async () => {
        await placeFile('mine');
        return DOCS;
      });
      prompts.addAnother.resolves(false);

      const result = await execute();

      expect(result.isFailed()).to.be.true;
      expect(prompts.fileAppeared.calledOnce).to.be.true;
      expect(fsExtra.readFileSync(mcpPath(), 'utf-8')).to.equal('mine');
      expect(fsExtra.readJsonSync(configPath()).plugin).to.deep.equal(PLUGIN);
    });

    it('fails without turning the switch on when the file cannot be written', async () => {
      prompts.inputServer.resolves(DOCS);
      prompts.addAnother.resolves(false);
      await fsExtra.outputFile(path.join(sourceDirectory, 'plugin-resources'), 'a file where the folder goes');

      const result = await execute();

      expect(result.isFailed()).to.be.true;
      expect(prompts.fileNotWritten.calledOnce).to.be.true;
      expect(fsExtra.readJsonSync(configPath()).plugin).to.deep.equal(PLUGIN);
    });
  });

  describe('a cancel', () => {
    const untouched = () => {
      expect(fsExtra.readJsonSync(configPath()).plugin).to.deep.equal(PLUGIN);
      expect(fsExtra.existsSync(mcpPath())).to.be.false;
    };

    const cancelled = async () => {
      const result = await execute();

      expect(result.isCancelled()).to.be.true;
      expect(prompts.mcpCancelled.calledOnce).to.be.true;
      untouched();
    };

    it('at the question writes nothing', async () => {
      prompts.confirmMcp.resolves(undefined);

      await cancelled();
    });

    it('at the route writes nothing', async () => {
      prompts.selectRoute.resolves(undefined);

      await cancelled();
    });

    it('while the file is being placed writes nothing', async () => {
      prompts.selectRoute.resolves('own');
      prompts.selectWhenPlaced.resolves(undefined);

      await cancelled();
    });

    it('at "what next" writes nothing', async () => {
      prompts.selectRoute.resolves('own');
      prompts.selectWhenPlaced.resolves('again');
      prompts.selectNextWithoutFile.resolves(undefined);

      await cancelled();
    });

    it('at "what next" for a file that cannot be used leaves it as it is', async () => {
      await placeFile('{ not json');
      prompts.selectNext.resolves(undefined);

      const result = await execute();

      expect(result.isCancelled()).to.be.true;
      expect(fsExtra.readFileSync(mcpPath(), 'utf-8')).to.equal('{ not json');
      untouchedConfig();
    });

    it('part-way through a server discards the ones already entered', async () => {
      prompts.selectRoute.resolves('create');
      prompts.inputServer.onFirstCall().resolves(DOCS).onSecondCall().resolves(undefined);
      prompts.addAnother.resolves(true);

      await cancelled();
    });

    it('at "add another" discards the servers entered', async () => {
      prompts.selectRoute.resolves('create');
      prompts.inputServer.resolves(DOCS);
      prompts.addAnother.resolves(undefined);

      await cancelled();
    });
  });

  describe('an answer that cannot be recorded', () => {
    it('fails, saying apimatic.json could not be written', async () => {
      prompts.confirmMcp.resolves(false);
      sinon.stub(FileService.prototype, 'replaceContents').rejects(new Error('EACCES: permission denied'));

      const result = await execute();

      expect(result.isFailed()).to.be.true;
      expect(prompts.pluginConfigNotWritten.calledOnce).to.be.true;
    });

    it('fails, saying apimatic.json could not be read, when its resources are malformed', async () => {
      await fsExtra.outputJson(configPath(), { plugin: { ...PLUGIN, resources: 'mcp' } });
      prompts.confirmMcp.resolves(false);

      const result = await execute();

      expect(result.isFailed()).to.be.true;
      expect(prompts.pluginConfigUnreadable.calledOnce).to.be.true;
    });
  });
});
