import * as path from 'path';
import fsExtra from 'fs-extra';
import sinon from 'sinon';
import { expect } from 'chai';
import { err, ok } from 'neverthrow';
import { dir as tmpDir, DirectoryResult } from 'tmp-promise';
import { ActionResult } from '../../../src/actions/action-result.js';
import { PluginRecordMetadataAction } from '../../../src/actions/plugin/record-metadata.js';
import { PluginRecordMetadataPrompts } from '../../../src/prompts/plugin/record-metadata.js';
import { ApiService } from '../../../src/infrastructure/services/api-service.js';
import { ServiceError } from '../../../src/infrastructure/service-error.js';
import { SubscriptionInfo } from '../../../src/types/api/account.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { PluginIdentityData } from '../../../src/types/plugin/plugin-config.js';
import { ProjectContext } from '../../../src/types/project-context.js';
import { CommandMetadata } from '../../../src/types/common/command-metadata.js';

const COMMAND_METADATA: CommandMetadata = { commandName: 'plugin generate', shell: 'test' };

// Kept deliberately different from EXAMPLES: if the two matched, an action that dropped
// the answers and wrote its own examples would still satisfy every assertion below.
const ANSWERS = { pluginId: 'bank-of-acme', pluginName: 'Bank of Acme' };

const EXAMPLES = { pluginId: 'acme-payments', pluginName: 'Acme Payments' };

const ACCOUNT = {
  FullName: 'Acme',
  Email: 'developers@acme.com'
} as unknown as SubscriptionInfo;

describe('PluginRecordMetadataAction', () => {
  let tmpDirResult: DirectoryResult;
  let sourceDirectory: string;
  let action: PluginRecordMetadataAction;

  const project = () => ProjectContext.in(new DirectoryPath(path.dirname(sourceDirectory)));
  const execute = () => action.execute(project());

  const configPath = () => path.join(sourceDirectory, 'apimatic.json');
  /** The plugin block as written: what this action owns in the file. */
  const writtenPlugin = (): PluginIdentityData => fsExtra.readJsonSync(configPath()).plugin;

  beforeEach(async () => {
    tmpDirResult = await tmpDir({ unsafeCleanup: true });
    sourceDirectory = path.join(tmpDirResult.path, 'some-project-folder', 'src');
    await fsExtra.ensureDir(sourceDirectory);

    sinon.stub(ApiService.prototype, 'getAccountInfo').resolves(ok(ACCOUNT));

    action = new PluginRecordMetadataAction(new DirectoryPath(tmpDirResult.path), COMMAND_METADATA, 'auth-key');
  });

  afterEach(async () => {
    sinon.restore();
    await tmpDirResult.cleanup();
  });

  const answers = (overrides: Partial<typeof ANSWERS> = {}) =>
    sinon
      .stub(PluginRecordMetadataPrompts.prototype, 'inputPluginNaming')
      .resolves({ naming: { ...ANSWERS, ...overrides } });

  it('writes the answers, the starting version and a default licence into the plugin block', async () => {
    answers();

    const result = await execute();

    expect(result.isSuccess()).to.be.true;
    expect(writtenPlugin()).to.include({ ...ANSWERS, pluginVersion: '0.1.0', license: 'MIT' });
  });

  it('keeps a version the file already holds', async () => {
    await fsExtra.writeJson(configPath(), { plugin: { pluginVersion: '2.1.0' } });
    answers();

    await execute();

    expect(writtenPlugin()).to.include({ ...ANSWERS, pluginVersion: '2.1.0' });
  });

  it('records the author from the account', async () => {
    answers();

    await execute();

    expect(writtenPlugin().author).to.deep.equal({ name: 'Acme', email: 'developers@acme.com' });
  });

  it('offers the hard-coded examples as the prompt placeholders', async () => {
    const inputPluginNaming = answers();

    await execute();

    expect(inputPluginNaming.firstCall.args[0]).to.deep.equal(EXAMPLES);
  });

  it('cancels without writing anything when the user escapes the prompts', async () => {
    sinon
      .stub(PluginRecordMetadataPrompts.prototype, 'inputPluginNaming')
      .resolves({ cancelled: 'A plugin ID is required' });

    const result = await execute();

    expect(result.isCancelled()).to.be.true;
    expect(fsExtra.existsSync(configPath())).to.be.false;
  });

  // The outro prints the result's message, so a reason left on it would be shown twice.
  it('names the missing answer once, in the warning', async () => {
    sinon
      .stub(PluginRecordMetadataPrompts.prototype, 'inputPluginNaming')
      .resolves({ cancelled: 'A plugin name is required' });
    const metadataCancelled = sinon.stub(PluginRecordMetadataPrompts.prototype, 'metadataCancelled');

    const result = await execute();

    expect(metadataCancelled.calledOnceWithExactly('A plugin name is required')).to.be.true;
    expect(result.isCancelled()).to.be.true;
    expect(result.getMessage()).to.equal(ActionResult.cancelled().getMessage());
  });

  it('still writes the config when the account lookup fails, leaving the author out', async () => {
    answers();
    (ApiService.prototype.getAccountInfo as sinon.SinonStub).resolves(err(ServiceError.ServerError));
    const accountInfoUnavailable = sinon.stub(PluginRecordMetadataPrompts.prototype, 'accountInfoUnavailable');

    const result = await execute();

    expect(result.isSuccess()).to.be.true;
    expect(accountInfoUnavailable.called).to.be.true;
    expect(writtenPlugin()).to.not.have.property('author');
    expect(writtenPlugin().pluginId).to.equal(ANSWERS.pluginId);
  });

  it('fails rather than overwriting a config it could not read', async () => {
    await fsExtra.writeFile(configPath(), '{ not json');
    answers();
    const pluginConfigUnreadable = sinon.stub(PluginRecordMetadataPrompts.prototype, 'pluginConfigUnreadable');

    const result = await execute();

    expect(result.isFailed()).to.be.true;
    expect(pluginConfigUnreadable.called).to.be.true;
    expect(fsExtra.readFileSync(configPath(), 'utf-8')).to.equal('{ not json');
  });
});
