import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import { ok } from 'neverthrow';
import sinon from 'sinon';
import { SdkPublishInteractiveAction } from '../../../src/actions/sdk/publish/interactive.js';
import { PublishingApiService } from '../../../src/infrastructure/services/publishing-api-service.js';
import { SdkGeneratePrompts } from '../../../src/prompts/sdk/generate.js';
import { SdkPublishPrompts } from '../../../src/prompts/sdk/publish.js';
import { SdkPublishInteractivePrompts } from '../../../src/prompts/sdk/publish/interactive.js';
import { CommandMetadata } from '../../../src/types/common/command-metadata.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { PublishingProfileItem } from '../../../src/types/publish-api/publishing-profile-item.js';
import { SemVersion } from '../../../src/types/publish/version.js';
import { Language, Stability } from '../../../src/types/sdk/generate.js';
import { emptyGlobalGitConfig } from '../../helpers/git-environment.js';
import { Files, stubSdkGeneration } from '../../helpers/sdk-generation.js';

const COMMAND_METADATA: CommandMetadata = { commandName: 'sdk publish', shell: 'test' };
const GIT = { isEnabled: true, credentialsId: 'c', repositoryName: 'sdk', branch: 'main' };
const PROFILE = {
  id: 'c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6',
  name: 'profile',
  apiGroupId: 'group',
  apiGroupName: 'Group',
  cSharpConfiguration: null,
  goConfiguration: null,
  javaConfiguration: null,
  phpConfiguration: null,
  pythonConfiguration: null,
  rubyConfiguration: null,
  typeScriptConfiguration: null,
  cSharpGitConfiguration: GIT,
  goGitConfiguration: null,
  javaGitConfiguration: null,
  phpGitConfiguration: null,
  pythonGitConfiguration: GIT,
  rubyGitConfiguration: null,
  typeScriptGitConfiguration: null
} satisfies PublishingProfileItem;

describe('SdkPublishInteractiveAction — the tests project', () => {
  let root: string;
  let generates: (files: Files) => Promise<void>;
  let generateSdk: sinon.SinonStub;
  let includeTests: sinon.SinonStub;
  let publishingSummary: sinon.SinonStub;
  let restoreConfig: () => void;

  /** A guided run of `language` from the profile, every other question answered. */
  const publish = (language: Language) => {
    sinon.stub(SdkPublishInteractivePrompts.prototype, 'selectLanguage').resolves(language);
    sinon
      .stub(SdkPublishInteractivePrompts.prototype, 'inputSdkDirectory')
      .resolves(new DirectoryPath(path.join(root, 'sdk', language)));
    return new SdkPublishInteractiveAction(new DirectoryPath(root), COMMAND_METADATA).execute(
      new DirectoryPath(root),
      false,
      sinon.stub()
    );
  };

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-publish-guided-'));
    ({ generates, generateSdk } = stubSdkGeneration(root));
    await generates({ 'README.md': '# sdk' });
    restoreConfig = emptyGlobalGitConfig(root);

    sinon.stub(PublishingApiService.prototype, 'getPublishingProfiles').resolves(ok([PROFILE]));
    sinon
      .stub(PublishingApiService.prototype, 'publishSdkPackage')
      .resolves(ok({ publishLogId: 'log', publishingLogUrl: 'https://logs.test/log' }));

    const prompts = SdkPublishInteractivePrompts.prototype;
    sinon.stub(prompts, 'inputWorkingDirectory').resolves(new DirectoryPath(root));
    sinon.stub(prompts, 'getPublishingProfiles').callsFake((fn) => fn);
    sinon.stub(prompts, 'selectPublishingProfile').resolves(PROFILE);
    sinon.stub(prompts, 'selectStability').resolves(Stability.STABLE);
    sinon.stub(prompts, 'inputVersion').resolves(SemVersion.tryCreate('1.0.0')._unsafeUnwrap());
    sinon.stub(prompts, 'confirmPublishing').resolves(true);
    sinon.stub(SdkPublishPrompts.prototype, 'sourceCodeOnlyPublishingNotice');
    publishingSummary = sinon.stub(prompts, 'publishingSummary');
    includeTests = sinon.stub(prompts, 'includeTests');

    sinon.stub(SdkGeneratePrompts.prototype, 'sdkGenerated');
    sinon.stub(SdkGeneratePrompts.prototype, 'gitInitSteps');
    sinon.stub(SdkPublishPrompts.prototype, 'publishSdk').callsFake((fn) => fn);
    sinon.stub(SdkPublishPrompts.prototype, 'publishingRunningNotice');
    sinon.stub(SdkPublishPrompts.prototype, 'publishingLogsMessage');
    sinon.stub(SdkPublishPrompts.prototype, 'pollPublishingStatus').resolves('succeeded');
  });

  afterEach(() => {
    restoreConfig();
    sinon.restore();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('asks a C# run whether to generate the tests project, and generates it on yes', async () => {
    includeTests.resolves(true);

    expect((await publish(Language.CSHARP)).isSuccess()).to.be.true;

    expect(includeTests.calledOnce).to.be.true;
    expect(generateSdk.firstCall.args[3]).to.be.true;
    expect(publishingSummary.firstCall.args[0]).to.contain('Tests:     generated with the SDK');
  });

  it('generates the C# SDK alone when the answer is no', async () => {
    includeTests.resolves(false);

    expect((await publish(Language.CSHARP)).isSuccess()).to.be.true;

    expect(generateSdk.firstCall.args[3]).to.be.false;
    expect(publishingSummary.firstCall.args[0]).to.not.contain('Tests:');
  });

  it('does not ask a run of a language without tests', async () => {
    expect((await publish(Language.PYTHON)).isSuccess()).to.be.true;

    expect(includeTests.called).to.be.false;
    expect(generateSdk.firstCall.args[3]).to.be.false;
  });

  it('stops, generating nothing, when the question is cancelled', async () => {
    includeTests.resolves(undefined);
    const noTestsChoiceMade = sinon.stub(SdkPublishInteractivePrompts.prototype, 'noTestsChoiceMade');

    expect((await publish(Language.CSHARP)).isCancelled()).to.be.true;

    expect(noTestsChoiceMade.calledOnce).to.be.true;
    expect(generateSdk.called).to.be.false;
  });
});

describe('SdkPublishInteractiveAction — the SDK directory', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-publish-guided-'));
    sinon.stub(PublishingApiService.prototype, 'getPublishingProfiles').resolves(ok([PROFILE]));

    const prompts = SdkPublishInteractivePrompts.prototype;
    sinon.stub(prompts, 'inputWorkingDirectory').resolves(new DirectoryPath(root));
    sinon.stub(prompts, 'getPublishingProfiles').callsFake((fn) => fn);
    sinon.stub(prompts, 'selectPublishingProfile').resolves(PROFILE);
    sinon.stub(prompts, 'selectLanguage').resolves(Language.PYTHON);
    sinon.stub(prompts, 'noSdkDirectoryProvided').resolves();
  });

  afterEach(() => {
    sinon.restore();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** The check the question runs on each value typed, taken from a run that stops at the question. */
  const sdkDirectoryCheck = async () => {
    const inputSdkDirectory = sinon
      .stub(SdkPublishInteractivePrompts.prototype, 'inputSdkDirectory')
      .resolves(undefined);
    await new SdkPublishInteractiveAction(new DirectoryPath(root), COMMAND_METADATA).execute(
      new DirectoryPath(root),
      false,
      sinon.stub()
    );
    return inputSdkDirectory.firstCall.args[1];
  };

  // The SDK directory is emptied before the SDK is written, so one holding the source would delete it.
  it('refuses a directory that holds the source while it is typed', async () => {
    const check = await sdkDirectoryCheck();

    expect(check(root)).to.contain('contains your source directory');
    expect(check(path.join(root, 'sdk'))).to.be.undefined;
    expect(check('')).to.be.undefined;
  });
});
