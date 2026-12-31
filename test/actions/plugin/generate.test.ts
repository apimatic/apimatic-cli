import * as path from 'path';
import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import AdmZip from 'adm-zip';
import fsExtra from 'fs-extra';
import sinon from 'sinon';
import { expect } from 'chai';
import { log } from '@clack/prompts';
import { err, ok } from 'neverthrow';
import { dir as tmpDir, DirectoryResult } from 'tmp-promise';
import { PluginGenerateAction } from '../../../src/actions/plugin/generate.js';
import { PluginGeneratePrompts } from '../../../src/prompts/plugin/generate.js';
import { PluginRecordMcpPrompts } from '../../../src/prompts/plugin/record-mcp.js';
import { PluginRecordMetadataPrompts } from '../../../src/prompts/plugin/record-metadata.js';
import { ApiService } from '../../../src/infrastructure/services/api-service.js';
import { SubscriptionInfo } from '../../../src/types/api/account.js';
import { PluginService } from '../../../src/infrastructure/services/plugin-service.js';
import { ServiceError } from '../../../src/infrastructure/service-error.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { FileName } from '../../../src/types/file/fileName.js';
import { FilePath } from '../../../src/types/file/filePath.js';
import { FileProblem } from '../../../src/types/file/file-problem.js';
import { ZipService } from '../../../src/infrastructure/zip-service.js';
import { FileService } from '../../../src/infrastructure/file-service.js';
import { terminal } from '../../../src/infrastructure/terminal.js';
import { CommandMetadata } from '../../../src/types/common/command-metadata.js';
import { PublishingApiService } from '../../../src/infrastructure/services/publishing-api-service.js';
import { ProjectContext } from '../../../src/types/project-context.js';
import { TempContext } from '../../../src/types/temp-context.js';
import { AVAILABLE_LANGUAGES, Language } from '../../../src/types/sdk/generate.js';
import { withoutEnvironment } from '../../helpers/environment.js';

const COMMAND_METADATA: CommandMetadata = { commandName: 'plugin generate', shell: 'test' };

describe('PluginGenerateAction', () => {
  const engineUrl = withoutEnvironment('APIMATIC_ENGINE_URL');
  let tmpDirResult: DirectoryResult;
  let sourceDirectory: string;
  let pluginDirectory: string;
  let action: PluginGenerateAction;

  let pluginArchive: Buffer;
  let selectLanguages: sinon.SinonStub;
  let isInteractive: sinon.SinonStub;
  let getPublishingProfiles: sinon.SinonStub;
  let confirmMcp: sinon.SinonStub;
  let configurationRecorded: sinon.SinonStub;
  /** Every file in the last zip handed to the service, by entry name. */
  let uploaded: Record<string, string>;

  /** What Notepad and PowerShell redirection leave at the front of a file, spelled out so it shows in a diff. */
  const BOM = String.fromCodePoint(0xfeff);

  const PLUGIN = { pluginId: 'acme-payments', pluginName: 'Acme Payments' };
  const LANGUAGES = { csharp: { publishing: { source: { repositoryUrl: 'https://github.com/acme/acme-csharp' } } } };

  const configPath = () => path.join(sourceDirectory, 'apimatic.json');
  const writeConfig = (config: object) => fsExtra.writeJson(configPath(), config);
  const writtenConfig = () => fsExtra.readJsonSync(configPath());

  /** The config the service actually reads: the copy, not the user's file. */
  const uploadedConfig = () => JSON.parse(uploaded['apimatic.json']);

  const project = () => ProjectContext.in(new DirectoryPath(path.dirname(sourceDirectory)));

  const execute = (force = false) => action.execute(project(), new DirectoryPath(pluginDirectory), force);

  // The action expands what the service returns, so the stubbed payload has to be a genuine zip.
  // The upload is read while the stub runs: the temporary directory it sits in is gone once the
  // action returns.
  const generated = () =>
    sinon.stub(PluginService.prototype, 'generatePlugin').callsFake(async (srcDirZipPath: FilePath) => {
      uploaded = Object.fromEntries(
        new AdmZip(srcDirZipPath.toString())
          .getEntries()
          .filter((entry) => !entry.isDirectory)
          .map((entry) => [entry.entryName, entry.getData().toString('utf-8')])
      );
      return ok(Readable.from([pluginArchive]));
    });

  beforeEach(async () => {
    tmpDirResult = await tmpDir({ unsafeCleanup: true });
    const workingDirectory = path.join(tmpDirResult.path, 'acme-payments');
    sourceDirectory = path.join(workingDirectory, 'src');
    pluginDirectory = path.join(workingDirectory, 'plugin');
    uploaded = {};
    const archiveSource = path.join(tmpDirResult.path, 'archive-source');
    await fsExtra.outputFile(path.join(archiveSource, 'README.md'), '# plugin');
    await fsExtra.outputFile(path.join(archiveSource, 'skills', 'SKILL.md'), '# skill');
    const archivePath = new FilePath(new DirectoryPath(tmpDirResult.path), new FileName('plugin.zip'));
    (await new ZipService().archive(new DirectoryPath(archiveSource), archivePath))._unsafeUnwrap();
    pluginArchive = await fsExtra.readFile(archivePath.toString());

    await fsExtra.ensureDir(sourceDirectory);
    await writeConfig({ plugin: PLUGIN, languages: LANGUAGES });

    // The spinner would render to stdout; pass the underlying promise straight through.
    sinon.stub(PluginGeneratePrompts.prototype, 'generatePlugin').callsFake((fn) => fn);

    // The language prompt and the profile lookup sit on the paths that generate. Both default to
    // the quiet case — the prompt's own every-language default, no profile — so a test that is not
    // about either says nothing about them. Mocha runs without a terminal, which the prompt needs.
    selectLanguages = sinon.stub(PluginGeneratePrompts.prototype, 'selectLanguages').resolves([...AVAILABLE_LANGUAGES]);
    isInteractive = sinon.stub(terminal, 'isInteractive').returns(true);
    getPublishingProfiles = sinon.stub(PublishingApiService.prototype, 'getPublishingProfiles').resolves(ok([]));
    confirmMcp = sinon.stub(PluginRecordMcpPrompts.prototype, 'confirmMcp').resolves(false);
    configurationRecorded = sinon.stub(PluginGeneratePrompts.prototype, 'configurationRecorded');

    action = new PluginGenerateAction(new DirectoryPath(tmpDirResult.path), COMMAND_METADATA, 'auth-key');
  });

  afterEach(async () => {
    sinon.restore();
    await tmpDirResult.cleanup();
  });

  describe('input guards', () => {
    it('fails when the build and plugin directories are the same', async () => {
      const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');

      const result = await action.execute(project(), new DirectoryPath(sourceDirectory), false);

      expect(result.isFailed()).to.be.true;
      expect(generatePlugin.called).to.be.false;
    });

    it('fails when the src directory does not exist', async () => {
      const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');
      await fsExtra.remove(sourceDirectory);

      expect((await execute()).isFailed()).to.be.true;
      expect(generatePlugin.called).to.be.false;
    });
  });

  describe('overwrite guard', () => {
    beforeEach(() => fsExtra.outputFile(path.join(pluginDirectory, 'stale.md'), 'from a previous run'));

    it('cancels when the destination is not empty and the user declines', async () => {
      const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');
      sinon.stub(PluginGeneratePrompts.prototype, 'overwritePlugin').resolves(false);

      expect((await execute()).isCancelled()).to.be.true;
      expect(generatePlugin.called).to.be.false;
    });

    it('proceeds when the user accepts', async () => {
      generated();
      sinon.stub(PluginGeneratePrompts.prototype, 'overwritePlugin').resolves(true);

      expect((await execute()).isSuccess()).to.be.true;
    });

    it('never asks when --force is set', async () => {
      generated();
      const overwritePlugin = sinon.stub(PluginGeneratePrompts.prototype, 'overwritePlugin');

      expect((await execute(true)).isSuccess()).to.be.true;
      expect(overwritePlugin.called).to.be.false;
    });
  });

  describe('generation', () => {
    it('expands the downloaded artifact into the plugin directory', async () => {
      generated();

      const result = await execute();

      expect(result.isSuccess()).to.be.true;
      expect(fsExtra.readFileSync(path.join(pluginDirectory, 'README.md'), 'utf-8')).to.equal('# plugin');
      expect(fsExtra.readFileSync(path.join(pluginDirectory, 'skills', 'SKILL.md'), 'utf-8')).to.equal('# skill');
      expect(fsExtra.existsSync(path.join(pluginDirectory, 'plugin.zip'))).to.be.false;
    });
  });

  // The server reads the plugin's identity and languages from the `apimatic.json` in the upload.
  describe('the upload', () => {
    // Without a terminal a set-up project is asked nothing, so its file stays as these tests wrote it.
    beforeEach(() => isInteractive.returns(false));

    it('is src as it stands, apimatic.json beside the spec', async () => {
      generated();
      await fsExtra.outputFile(path.join(sourceDirectory, 'spec', 'openapi.json'), '{"openapi": "3.0.0"}');

      await execute();

      expect(JSON.parse(uploaded['apimatic.json'])).to.deep.equal({ plugin: PLUGIN, languages: LANGUAGES });
      expect(uploaded['spec/openapi.json']).to.equal('{"openapi": "3.0.0"}');
    });

    it('keeps content/ and leaves out static/', async () => {
      generated();
      await fsExtra.outputFile(path.join(sourceDirectory, 'content', 'index.md'), '# Home');
      await fsExtra.outputFile(path.join(sourceDirectory, 'static', 'images', 'logo.png'), 'png');

      await execute();

      expect(uploaded['content/index.md']).to.equal('# Home');
      expect(Object.keys(uploaded).filter((entry) => entry.startsWith('static/'))).to.be.empty;
    });

    it('synthesizes nothing: no plugin-config.json is written for the server', async () => {
      generated();

      await execute();

      expect(uploaded).to.not.have.property('plugin-config.json');
      expect(fsExtra.existsSync(path.join(sourceDirectory, 'plugin-config.json'))).to.be.false;
    });

    // The CLI reads past a mark an editor left at the front of the file, but the server parses
    // the file itself, so it must not travel with one. The user's own file is left as they saved
    // it, mark included: only the copy that is uploaded is rewritten.
    it('uploads no byte-order mark, and leaves the file as written', async () => {
      generated();
      const body =
        '{\r\n' +
        '\t"plugin": {"pluginId": "acme-payments", "pluginName": "Acme Payments"},\r\n' +
        '\t"languages": {"csharp": {"publishing": {"source": {"repositoryUrl": "https://github.com/acme/acme-csharp"}}}}\r\n' +
        '}\r\n';
      await fsExtra.writeFile(configPath(), BOM + body);

      expect((await execute()).isSuccess()).to.be.true;

      expect(uploaded['apimatic.json']).to.equal(body);
      expect(fsExtra.readFileSync(configPath(), 'utf-8')).to.equal(BOM + body);
    });

    it('fails rather than uploading a marked file it could not rewrite', async () => {
      const generatePlugin = generated();
      await fsExtra.writeFile(configPath(), BOM + JSON.stringify({ plugin: PLUGIN, languages: LANGUAGES }));
      sinon.stub(FileService.prototype, 'replaceContents').rejects(new Error('EACCES: permission denied'));
      const pluginNotGenerated = sinon.stub(PluginGeneratePrompts.prototype, 'pluginNotGenerated');

      expect((await execute()).isFailed()).to.be.true;
      expect(generatePlugin.called).to.be.false;
      expect(pluginNotGenerated.firstCall.args[0]).to.deep.equal({ kind: 'configNotPrepared', failure: 'unwritable' });
    });
  });

  describe('plugin config', () => {
    const ACCOUNT = { FullName: 'Acme', Email: 'developers@acme.com' } as unknown as SubscriptionInfo;
    const METADATA = { pluginId: 'acme-payments', pluginName: 'Acme Payments', pluginVersion: '0.1.0' };
    const CSHARP = { publishing: { source: { repositoryUrl: 'https://github.com/acme/acme-csharp' } } };

    // The real PluginRecordMetadataAction runs; only its prompts and the account call are stubbed,
    // so these assert what actually lands on disk.
    const answersMetadata = () =>
      sinon.stub(PluginRecordMetadataPrompts.prototype, 'inputPluginMetadata').resolves({ metadata: METADATA });
    const cancelsMetadata = (reason = 'A plugin ID is required') =>
      sinon.stub(PluginRecordMetadataPrompts.prototype, 'inputPluginMetadata').resolves({ cancelled: reason });

    beforeEach(() => {
      sinon.stub(PluginRecordMetadataPrompts.prototype, 'spinnerAccountInfo').callsFake((fn) => fn);
      sinon.stub(ApiService.prototype, 'getAccountInfo').resolves(ok(ACCOUNT));
    });

    it('fails without generating when the config cannot be read', async () => {
      await fsExtra.writeFile(configPath(), '{ not json');
      const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');
      const pluginConfigUnreadable = sinon.stub(PluginGeneratePrompts.prototype, 'pluginConfigUnreadable');

      expect((await execute()).isFailed()).to.be.true;
      expect(pluginConfigUnreadable.called).to.be.true;
      expect(generatePlugin.called).to.be.false;
    });

    // The feature: a user with a spec, no publishing profile and no SDK anywhere gets a plugin.
    // This is the state that used to end in `success()` with nothing generated.
    it('creates the config and generates with nothing published and no SDK on disk', async () => {
      await fsExtra.remove(configPath());
      answersMetadata();
      selectLanguages.resolves([Language.CSHARP, Language.TYPESCRIPT]);
      const generatePlugin = generated();

      const result = await execute();

      expect(result.isSuccess()).to.be.true;
      expect(writtenConfig().plugin).to.include(METADATA);
      expect(generatePlugin.called).to.be.true;
    });

    it('records a selected language as an empty entry, which is what asks for a bundled SDK', async () => {
      await writeConfig({ plugin: METADATA, languages: {} });
      selectLanguages.resolves([Language.CSHARP, Language.PYTHON]);
      generated();

      await execute();

      expect(writtenConfig().languages).to.deep.equal({ csharp: {}, python: {} });
    });

    it('fills in the plugin block and generates when sdk publish already recorded a language', async () => {
      await writeConfig({ languages: { csharp: CSHARP } });
      answersMetadata();
      const generatePlugin = generated();

      const result = await execute();

      expect(result.isSuccess()).to.be.true;
      const config = writtenConfig();
      expect(config.plugin).to.include(METADATA);
      expect(config.languages).to.deep.equal({ csharp: CSHARP });
      expect(selectLanguages.called).to.be.false;
      expect(generatePlugin.called).to.be.true;
    });

    // A published entry records where the SDK actually went; a selection may add to the file but
    // never edit what is recorded. Ruby cannot go into a plugin, so the languages are still asked.
    it('leaves a published entry byte-identical while adding the languages selected beside it', async () => {
      const ruby = { publishing: { source: { repositoryUrl: 'https://github.com/acme/acme-ruby' } } };
      await writeConfig({ languages: { ruby } });
      answersMetadata();
      selectLanguages.resolves([Language.TYPESCRIPT]);
      generated();

      await execute();

      expect(writtenConfig().languages).to.deep.equal({ ruby, typescript: {} });
    });

    it('generates for a language recorded with neither a source nor a package', async () => {
      await writeConfig({ plugin: METADATA, languages: { csharp: {} } });
      const generatePlugin = generated();

      const result = await execute();

      expect(result.isSuccess()).to.be.true;
      expect(generatePlugin.called).to.be.true;
    });

    // Asked only while `languages` names nothing a plugin can carry, whatever the `plugin` block holds.
    describe('language selection', () => {
      beforeEach(() => answersMetadata());

      it('generates from the languages a set-up project records, without asking, and says so', async () => {
        await writeConfig({ plugin: METADATA, languages: { csharp: CSHARP, python: {} } });
        const included = sinon.stub(PluginGeneratePrompts.prototype, 'recordedLanguagesIncluded');
        generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect(selectLanguages.called).to.be.false;
        expect(included.calledOnceWith([Language.CSHARP, Language.PYTHON])).to.be.true;
        expect(Object.keys(uploadedConfig().languages)).to.deep.equal(['csharp', 'python']);
      });

      // What `sdk publish` leaves behind: languages, and no plugin block yet.
      it('asks only for the plugin identity when the languages are recorded, and says where they came from', async () => {
        await writeConfig({ languages: { csharp: CSHARP } });
        const inputPluginMetadata = PluginRecordMetadataPrompts.prototype.inputPluginMetadata as sinon.SinonStub;
        const included = sinon.stub(PluginGeneratePrompts.prototype, 'recordedLanguagesIncluded');
        generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect(inputPluginMetadata.calledOnce).to.be.true;
        expect(selectLanguages.called).to.be.false;
        expect(included.calledOnceWith([Language.CSHARP])).to.be.true;
        expect(Object.keys(uploadedConfig().languages)).to.deep.equal(['csharp']);
      });

      // Were the picker shown, clearing TypeScript would drop its unpublished entry from the file.
      it('leaves the recorded languages, and every other block, as they were', async () => {
        const portal = { site: { name: 'Acme Payments' } };
        await writeConfig({ portal, languages: { csharp: {}, typescript: {} } });
        selectLanguages.resolves([Language.CSHARP]);
        generated();

        await execute();

        const config = writtenConfig();
        expect(config.languages).to.deep.equal({ csharp: {}, typescript: {} });
        expect(config.portal).to.deep.equal(portal);
        expect(config.plugin).to.include(METADATA);
      });

      it('asks only for the languages when the plugin block is there and no language the plugin can carry is recorded', async () => {
        await writeConfig({ plugin: METADATA, languages: { ruby: {} } });
        const inputPluginMetadata = PluginRecordMetadataPrompts.prototype.inputPluginMetadata as sinon.SinonStub;
        generated();

        await execute();

        expect(selectLanguages.calledOnce).to.be.true;
        expect(inputPluginMetadata.called).to.be.false;
      });

      it('asks for the languages of a project whose apimatic.json has no languages block', async () => {
        await writeConfig({ plugin: METADATA });
        selectLanguages.resolves([Language.PYTHON]);
        generated();

        await execute();

        expect(selectLanguages.calledOnce).to.be.true;
        expect(writtenConfig().languages).to.deep.equal({ python: {} });
      });

      // Otherwise Node ends the run with a warning about an unsettled await and nothing more.
      it('fails before asking anything when it has to ask and there is no terminal', async () => {
        await fsExtra.remove(configPath());
        isInteractive.returns(false);
        const needsTerminal = sinon.stub(PluginGeneratePrompts.prototype, 'setupNeedsTerminal');
        const inputPluginMetadata = PluginRecordMetadataPrompts.prototype.inputPluginMetadata as sinon.SinonStub;
        const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');

        expect((await execute()).isFailed()).to.be.true;
        const [, config] = needsTerminal.firstCall.args;
        expect(config.hasMetadata()).to.be.false;
        expect(config.hasRecordedLanguages()).to.be.false;
        expect(inputPluginMetadata.called).to.be.false;
        expect(selectLanguages.called).to.be.false;
        expect(generatePlugin.called).to.be.false;
      });

      it('fails without a terminal when only the plugin identity is missing, and says so', async () => {
        await writeConfig({ languages: { csharp: {} } });
        isInteractive.returns(false);
        const needsTerminal = sinon.stub(PluginGeneratePrompts.prototype, 'setupNeedsTerminal');
        const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');

        expect((await execute()).isFailed()).to.be.true;
        const [, config] = needsTerminal.firstCall.args;
        expect(config.hasMetadata()).to.be.false;
        expect(config.hasRecordedLanguages()).to.be.true;
        expect(generatePlugin.called).to.be.false;
        expect(writtenConfig()).to.deep.equal({ languages: { csharp: {} } });
      });

      it('fails without a terminal when only the languages are missing, and says so', async () => {
        await writeConfig({ plugin: METADATA, languages: {} });
        isInteractive.returns(false);
        const needsTerminal = sinon.stub(PluginGeneratePrompts.prototype, 'setupNeedsTerminal');
        const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');

        expect((await execute()).isFailed()).to.be.true;
        const [, config] = needsTerminal.firstCall.args;
        expect(config.hasMetadata()).to.be.true;
        expect(config.hasRecordedLanguages()).to.be.false;
        expect(generatePlugin.called).to.be.false;
      });

      it('generates without a terminal for a project set up for a plugin', async () => {
        isInteractive.returns(false);
        generated();

        expect((await execute()).isSuccess()).to.be.true;
      });

      // The one way this command ends with no plugin, and the exit code is the point: `success()`
      // here is indistinguishable from a real generation to `&&`, to CI and to quickstart.
      it('cancels with 130 when nothing is selected', async () => {
        await writeConfig({ plugin: METADATA, languages: {} });
        selectLanguages.resolves([]);
        const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');
        const noLanguages = sinon.stub(PluginGeneratePrompts.prototype, 'noLanguagesSelected');

        const result = await execute();

        expect(result.isCancelled()).to.be.true;
        expect(result.getExitCode()).to.equal(130);
        expect(noLanguages.called).to.be.true;
        expect(generatePlugin.called).to.be.false;
      });

      it('cancels with 130 when the prompt is escaped', async () => {
        await writeConfig({ plugin: METADATA, languages: {} });
        selectLanguages.resolves(undefined);
        const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');
        sinon.stub(PluginGeneratePrompts.prototype, 'noLanguagesSelected');

        const result = await execute();

        expect(result.isCancelled()).to.be.true;
        expect(result.getExitCode()).to.equal(130);
        expect(generatePlugin.called).to.be.false;
      });

      // php, ruby and go have no v4 renderer, so the service drops them. The entry stays; the
      // omission is named, because nothing else would show it.
      it('names a language the plugin cannot include, and leaves its entry alone', async () => {
        const ruby = { publishing: { source: { repositoryUrl: 'https://github.com/acme/acme-ruby' } } };
        await writeConfig({ plugin: METADATA, languages: { csharp: CSHARP, ruby } });
        const notIncluded = sinon.stub(PluginGeneratePrompts.prototype, 'languagesNotIncluded');
        generated();

        await execute();

        expect(notIncluded.calledOnceWith(['ruby'])).to.be.true;
        expect(writtenConfig().languages.ruby).to.deep.equal(ruby);
      });
    });

    describe('publishing profile', () => {
      // `sdk publish`'s own test of a usable profile: one with nothing enabled can publish
      // nothing, so it is not a profile as far as the recommendation is concerned.
      const hasProfile = () =>
        getPublishingProfiles.resolves(
          ok([{ id: 'profile-1', cSharpGitConfiguration: { isEnabled: true, repositoryName: 'acme/acme-csharp' } }])
        );

      const stubProfilePrompts = () => ({
        confirm: sinon.stub(PluginGeneratePrompts.prototype, 'confirmLocalPlugin').resolves(true),
        preview: sinon.stub(PluginGeneratePrompts.prototype, 'previewOnly')
      });

      it('recommends publishing first, then generates when the user continues', async () => {
        await writeConfig({ plugin: METADATA, languages: {} });
        selectLanguages.resolves([Language.CSHARP]);
        hasProfile();
        const prompts = stubProfilePrompts();
        const generatePlugin = generated();

        const result = await execute();

        expect(result.isSuccess()).to.be.true;
        expect(prompts.confirm.calledOnceWith(false)).to.be.true;
        expect(generatePlugin.called).to.be.true;
        expect(prompts.preview.called).to.be.true;
      });

      // A profile with no language enabled cannot publish anything, so recommending it would send
      // the user to a command that refuses them.
      it('says nothing when the only profile has no language enabled', async () => {
        await writeConfig({ plugin: METADATA, languages: {} });
        selectLanguages.resolves([Language.CSHARP]);
        getPublishingProfiles.resolves(ok([{ id: 'profile-1' }]));
        const prompts = stubProfilePrompts();
        const generatePlugin = generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect(prompts.confirm.called).to.be.false;
        expect(prompts.preview.called).to.be.false;
        expect(generatePlugin.called).to.be.true;
      });

      it('cancels without generating when the user declines', async () => {
        await writeConfig({ plugin: METADATA, languages: {} });
        selectLanguages.resolves([Language.CSHARP]);
        hasProfile();
        const prompts = stubProfilePrompts();
        prompts.confirm.resolves(false);
        sinon.stub(PluginGeneratePrompts.prototype, 'localPluginCancelled');
        const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');

        const result = await execute();

        expect(result.isCancelled()).to.be.true;
        expect(generatePlugin.called).to.be.false;
        // A run the user stopped may not leave the file claiming a language they never got.
        expect(writtenConfig().languages).to.deep.equal({});
      });

      // A user without a profile cannot act on "publish for production", so the run ends at the
      // install instructions rather than on a caveat they cannot clear.
      it('says nothing about publishing, and no preview note, when there is no profile', async () => {
        await writeConfig({ plugin: METADATA, languages: {} });
        selectLanguages.resolves([Language.CSHARP]);
        const prompts = stubProfilePrompts();
        generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect(prompts.confirm.called).to.be.false;
        expect(prompts.preview.called).to.be.false;
      });

      // Publishing runs on the APIMatic platform only, which a self-hosted setup does not call.
      it('does not look up publishing profiles with a self-hosted engine', async () => {
        engineUrl.set('http://engine.internal:8080');
        await writeConfig({ plugin: METADATA, languages: {} });
        selectLanguages.resolves([Language.CSHARP]);
        hasProfile();
        const prompts = stubProfilePrompts();
        const generatePlugin = generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect(getPublishingProfiles.called).to.be.false;
        expect(prompts.confirm.called).to.be.false;
        expect(prompts.preview.called).to.be.false;
        expect(generatePlugin.called).to.be.true;
      });

      // A run that asks nothing can be unattended, which the prompt is told, so the recommendation stands alone.
      it('recommends publishing first without asking when nothing else is asked', async () => {
        await writeConfig({ plugin: METADATA, languages: { csharp: {} } });
        hasProfile();
        const prompts = stubProfilePrompts();
        const generatePlugin = generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect(prompts.confirm.calledOnceWith(true)).to.be.true;
        expect(prompts.preview.called).to.be.true;
        expect(generatePlugin.called).to.be.true;
      });

      // The languages come from the file, but the user is there answering for the plugin's identity.
      it('asks whether to go on when the plugin identity is asked, even with the languages recorded', async () => {
        await writeConfig({ languages: { csharp: {} } });
        answersMetadata();
        hasProfile();
        const prompts = stubProfilePrompts();
        generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect(prompts.confirm.calledOnceWith(false)).to.be.true;
      });

      // Having a profile is not the trigger; building something local is. Every selected language
      // is already published here, so there is nothing preview about the result.
      it('says nothing when every selected language is already published', async () => {
        await writeConfig({ plugin: METADATA, languages: { csharp: CSHARP } });
        hasProfile();
        const prompts = stubProfilePrompts();
        generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect(prompts.confirm.called).to.be.false;
        expect(prompts.preview.called).to.be.false;
      });

      // Advisory only: a lookup that cannot answer must not fail a generation the user asked for.
      it('generates without the recommendation when the lookup fails', async () => {
        await writeConfig({ plugin: METADATA, languages: {} });
        selectLanguages.resolves([Language.CSHARP]);
        getPublishingProfiles.resolves(err(ServiceError.ServerError));
        const prompts = stubProfilePrompts();
        const generatePlugin = generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect(prompts.confirm.called).to.be.false;
        expect(generatePlugin.called).to.be.true;
      });
    });

    it('cancels without generating when the metadata prompts are escaped', async () => {
      await fsExtra.remove(configPath());
      cancelsMetadata();
      const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');
      const metadataCancelled = sinon.stub(PluginRecordMetadataPrompts.prototype, 'metadataCancelled');

      const result = await execute();

      expect(result.isCancelled()).to.be.true;
      expect(metadataCancelled.called).to.be.true;
      expect(generatePlugin.called).to.be.false;
      expect(fsExtra.existsSync(configPath())).to.be.false;
    });

    it('leaves the recorded languages alone when the plugin identity prompt is escaped', async () => {
      await writeConfig({ languages: { csharp: {} } });
      cancelsMetadata();
      sinon.stub(PluginRecordMetadataPrompts.prototype, 'metadataCancelled');
      const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');

      expect((await execute()).isCancelled()).to.be.true;
      expect(generatePlugin.called).to.be.false;
      expect(writtenConfig()).to.deep.equal({ languages: { csharp: {} } });
    });

    it('reports the answer that was actually missing, not always the plugin id', async () => {
      await fsExtra.remove(configPath());
      cancelsMetadata('No plugin version was chosen');
      sinon.stub(PluginService.prototype, 'generatePlugin');
      const metadataCancelled = sinon.stub(PluginRecordMetadataPrompts.prototype, 'metadataCancelled');

      await execute();

      expect(metadataCancelled.firstCall.args[0]).to.equal('No plugin version was chosen');
    });

    it('generates straight away when the config is already complete', async () => {
      const inputPluginMetadata = answersMetadata();
      generated();

      expect((await execute()).isSuccess()).to.be.true;
      expect(inputPluginMetadata.called).to.be.false;
    });
  });

  describe('MCP servers', () => {
    const METADATA = { pluginId: 'acme-payments', pluginName: 'Acme Payments', pluginVersion: '0.1.0' };
    const SERVERS = {
      mcpServers: {
        'acme-docs': { type: 'http', url: 'https://docs.acme.com/mcp', description: 'Guides.' }
      }
    };
    const UPLOADED_MCP = 'plugin-resources/mcp/mcp.json';

    let mcpIgnored: sinon.SinonStub;
    let mcpServersIncluded: sinon.SinonStub;
    let mcpNotInPlugin: sinon.SinonStub;
    let literalSecrets: sinon.SinonStub;

    const mcpPath = () => path.join(sourceDirectory, 'plugin-resources', 'mcp', 'mcp.json');
    const placeMcp = (contents: object | string = SERVERS) =>
      fsExtra.outputFile(mcpPath(), typeof contents === 'string' ? contents : JSON.stringify(contents));
    const withSwitch = (enabled: boolean) =>
      writeConfig({ plugin: { ...METADATA, resources: { mcp: { enabled } } }, languages: LANGUAGES });
    const neverAsked = () => writeConfig({ plugin: METADATA, languages: LANGUAGES });

    // A service that knows of MCP servers writes them into the plugin; the default archive is one that does not.
    const serviceWritesMcp = () => {
      const archive = new AdmZip();
      archive.addFile('README.md', Buffer.from('# plugin'));
      archive.addFile('.mcp.json', Buffer.from('{}'));
      pluginArchive = archive.toBuffer();
    };

    beforeEach(() => {
      mcpIgnored = sinon.stub(PluginGeneratePrompts.prototype, 'mcpIgnored');
      mcpServersIncluded = sinon.stub(PluginGeneratePrompts.prototype, 'mcpServersIncluded');
      mcpNotInPlugin = sinon.stub(PluginGeneratePrompts.prototype, 'mcpNotInPlugin');
      literalSecrets = sinon.stub(PluginGeneratePrompts.prototype, 'literalSecrets');
    });

    describe('with the switch on', () => {
      beforeEach(() => withSwitch(true));

      it('uploads the file and says which servers the plugin includes, and from where, asking nothing', async () => {
        generated();
        serviceWritesMcp();
        await placeMcp();

        expect((await execute()).isSuccess()).to.be.true;

        expect(JSON.parse(uploaded[UPLOADED_MCP])).to.deep.equal(SERVERS);
        expect(mcpServersIncluded.calledOnce).to.be.true;
        expect(mcpServersIncluded.firstCall.args[0].toString()).to.equal(mcpPath());
        expect(mcpServersIncluded.firstCall.args[1]).to.deep.equal(['acme-docs']);
        expect(confirmMcp.called).to.be.false;
        expect(mcpNotInPlugin.called).to.be.false;
        expect(configurationRecorded.called).to.be.false;
      });

      it('stops on a file it cannot use, before anything is asked, written or uploaded', async () => {
        const generatePlugin = generated();
        const mcpFileInvalid = sinon.stub(PluginGeneratePrompts.prototype, 'mcpFileInvalid');
        await placeMcp({ mcpServers: { 'acme-docs': { ...SERVERS.mcpServers['acme-docs'], type: 'stdio' } } });
        await writeConfig({ plugin: { ...METADATA, resources: { mcp: { enabled: true } } } });

        expect((await execute()).isFailed()).to.be.true;

        const [file, findings] = mcpFileInvalid.firstCall.args;
        expect(file.toString()).to.equal(mcpPath());
        expect(findings).to.deep.equal([
          { field: 'mcpServers.acme-docs.type', problem: 'is "stdio", which is not one of http, sse or ws' }
        ]);
        expect(selectLanguages.called).to.be.false;
        expect(generatePlugin.called).to.be.false;
        expect(writtenConfig()).to.deep.equal({ plugin: { ...METADATA, resources: { mcp: { enabled: true } } } });
      });

      it('stops when the file is not there, saying where it should be', async () => {
        const generatePlugin = generated();
        const mcpFileMissing = sinon.stub(PluginGeneratePrompts.prototype, 'mcpFileMissing');

        expect((await execute()).isFailed()).to.be.true;

        expect(mcpFileMissing.firstCall.args[0].toString()).to.equal(mcpPath());
        expect(generatePlugin.called).to.be.false;
      });

      it('stops the same way without a terminal', async () => {
        isInteractive.returns(false);
        const generatePlugin = generated();
        sinon.stub(PluginGeneratePrompts.prototype, 'mcpFileMissing');

        expect((await execute()).isFailed()).to.be.true;
        expect(generatePlugin.called).to.be.false;
      });

      it('warns when the engine is too old to write the servers into the plugin', async () => {
        generated();
        await placeMcp();

        expect((await execute()).isSuccess()).to.be.true;
        expect(mcpNotInPlugin.calledOnce).to.be.true;
        expect(mcpServersIncluded.called).to.be.false;
      });

      it('says the servers are included only once the plugin is generated with them', async () => {
        const generatePlugin = generated();
        serviceWritesMcp();
        await placeMcp();
        mcpServersIncluded.callsFake(() => expect(generatePlugin.called).to.be.true);

        expect((await execute()).isSuccess()).to.be.true;
        expect(mcpServersIncluded.calledOnce).to.be.true;
      });

      // That engine builds the plugin from the same upload, so it is sent the same file and held to the same checks.
      describe('on a self-hosted engine, which is treated as the service is', () => {
        beforeEach(() => engineUrl.set('http://engine.internal:8080'));

        it('uploads the file, and says the servers are included when the engine wrote them', async () => {
          generated();
          serviceWritesMcp();
          const server = { ...SERVERS.mcpServers['acme-docs'], headers: { Authorization: 'Bearer abc123' } };
          await placeMcp({ mcpServers: { 'acme-docs': server } });

          expect((await execute()).isSuccess()).to.be.true;

          expect(uploaded).to.have.property(UPLOADED_MCP);
          expect(mcpServersIncluded.calledOnce).to.be.true;
          expect(mcpNotInPlugin.called).to.be.false;
          expect(literalSecrets.lastCall.args[0]).to.deep.equal(['mcpServers.acme-docs.headers.Authorization']);
        });

        it('warns, and never says they are included, when the engine is too old to write them', async () => {
          generated();
          await placeMcp();

          expect((await execute()).isSuccess()).to.be.true;

          expect(mcpNotInPlugin.calledOnce).to.be.true;
          expect(mcpServersIncluded.called).to.be.false;
        });

        it('stops when the file is not there, or cannot be used', async () => {
          const mcpFileMissing = sinon.stub(PluginGeneratePrompts.prototype, 'mcpFileMissing');
          const mcpFileInvalid = sinon.stub(PluginGeneratePrompts.prototype, 'mcpFileInvalid');
          const generatePlugin = generated();

          expect((await execute()).isFailed()).to.be.true;
          await placeMcp('{ not json');
          expect((await execute(true)).isFailed()).to.be.true;

          expect(mcpFileMissing.calledOnce).to.be.true;
          expect(mcpFileInvalid.calledOnce).to.be.true;
          expect(generatePlugin.called).to.be.false;
        });
      });

      it('points out a credential written out in a header, and generates all the same', async () => {
        generated();
        serviceWritesMcp();
        const server = { ...SERVERS.mcpServers['acme-docs'], headers: { Authorization: 'Bearer abc123' } };
        await placeMcp({ mcpServers: { 'acme-docs': server } });

        expect((await execute()).isSuccess()).to.be.true;
        expect(literalSecrets.lastCall.args[0]).to.deep.equal(['mcpServers.acme-docs.headers.Authorization']);
      });
    });

    describe('with the switch off', () => {
      beforeEach(() => withSwitch(false));

      it('says a file that is there is not included, and does not upload it', async () => {
        generated();
        await placeMcp();

        expect((await execute()).isSuccess()).to.be.true;

        expect(mcpIgnored.firstCall.args[0].toString()).to.equal(mcpPath());
        expect(uploaded).to.not.have.property(UPLOADED_MCP);
        expect(confirmMcp.called).to.be.false;
        expect(mcpNotInPlugin.called).to.be.false;
      });

      it('says so for a file it could not have used either', async () => {
        generated();
        await placeMcp('{ not json');

        expect((await execute()).isSuccess()).to.be.true;
        expect(mcpIgnored.calledOnce).to.be.true;
      });

      it('says nothing when there is no file', async () => {
        generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect(mcpIgnored.called).to.be.false;
        expect(mcpServersIncluded.called).to.be.false;
      });
    });

    describe('never asked, without a terminal', () => {
      beforeEach(async () => {
        await neverAsked();
        isInteractive.returns(false);
      });

      it('generates as it always did: nothing asked, written or said', async () => {
        generated();

        expect((await execute()).isSuccess()).to.be.true;

        expect(confirmMcp.called).to.be.false;
        expect(mcpIgnored.called).to.be.false;
        expect(writtenConfig()).to.deep.equal({ plugin: METADATA, languages: LANGUAGES });
      });

      it('says a file that is there is not included, and neither uploads it nor records an answer', async () => {
        generated();
        await placeMcp();

        expect((await execute()).isSuccess()).to.be.true;

        expect(mcpIgnored.calledOnce).to.be.true;
        expect(uploaded).to.not.have.property(UPLOADED_MCP);
        expect(writtenConfig()).to.deep.equal({ plugin: METADATA, languages: LANGUAGES });
      });
    });

    describe('never asked, with a terminal', () => {
      beforeEach(() => neverAsked());

      it('asks a project that already has its identity, once', async () => {
        generated();

        expect((await execute()).isSuccess()).to.be.true;
        expect((await execute(true)).isSuccess()).to.be.true;

        expect(confirmMcp.calledOnce).to.be.true;
        expect(writtenConfig().plugin.resources).to.deep.equal({ mcp: { enabled: false } });
      });

      it('uploads a file the user said yes to on the same run', async () => {
        generated();
        serviceWritesMcp();
        confirmMcp.resolves(true);
        sinon.stub(PluginRecordMcpPrompts.prototype, 'serversFound');
        await placeMcp();

        expect((await execute()).isSuccess()).to.be.true;

        expect(uploaded).to.have.property(UPLOADED_MCP);
        expect(writtenConfig().plugin.resources).to.deep.equal({ mcp: { enabled: true } });
        expect(mcpServersIncluded.called).to.be.false;
      });

      it('confirms what was recorded, with the servers when the answer was yes', async () => {
        generated();
        serviceWritesMcp();
        confirmMcp.resolves(true);
        sinon.stub(PluginRecordMcpPrompts.prototype, 'serversFound');
        await placeMcp();

        await execute();

        expect(configurationRecorded.calledOnceWithExactly(METADATA, 1)).to.be.true;
      });

      // The note is the one place the answer is confirmed, so it is shown whatever the identity lacks.
      it('confirms the answer for a project whose identity has no version', async () => {
        const unversioned = { pluginId: METADATA.pluginId, pluginName: METADATA.pluginName };
        await writeConfig({ plugin: unversioned, languages: LANGUAGES });
        generated();

        await execute();

        expect(configurationRecorded.calledOnceWithExactly(undefined, 'off')).to.be.true;
      });

      it('asks on a self-hosted engine as it does anywhere else, and records the answer', async () => {
        engineUrl.set('http://engine.internal:8080');
        generated();
        await placeMcp();

        expect((await execute()).isSuccess()).to.be.true;

        expect(confirmMcp.calledOnce).to.be.true;
        expect(writtenConfig().plugin.resources).to.deep.equal({ mcp: { enabled: false } });
      });

      it('confirms what was recorded, without them when the answer was no', async () => {
        generated();
        await placeMcp();

        await execute();

        expect(configurationRecorded.calledOnceWithExactly(METADATA, 'off')).to.be.true;
        expect(mcpIgnored.called).to.be.false;
        expect(uploaded).to.not.have.property(UPLOADED_MCP);
      });

      it('generates without the servers, recording no answer, when a yes is given up on', async () => {
        generated();
        confirmMcp.resolves(true);
        sinon.stub(PluginRecordMcpPrompts.prototype, 'selectRoute').resolves('own');
        sinon.stub(PluginRecordMcpPrompts.prototype, 'placeYourFile');
        sinon.stub(PluginRecordMcpPrompts.prototype, 'selectWhenPlaced').resolves('without');
        sinon.stub(PluginRecordMcpPrompts.prototype, 'mcpDeferred');

        expect((await execute()).isSuccess()).to.be.true;

        expect(writtenConfig()).to.deep.equal({ plugin: METADATA, languages: LANGUAGES });
        expect(configurationRecorded.called).to.be.false;
        expect(uploaded).to.not.have.property(UPLOADED_MCP);
      });

      it('cancels without generating when the question is escaped', async () => {
        const generatePlugin = generated();
        confirmMcp.resolves(undefined);
        sinon.stub(PluginRecordMcpPrompts.prototype, 'mcpCancelled');

        const result = await execute();

        expect(result.isCancelled()).to.be.true;
        expect(generatePlugin.called).to.be.false;
        expect(writtenConfig()).to.deep.equal({ plugin: METADATA, languages: LANGUAGES });
        expect(configurationRecorded.called).to.be.false;
      });

      // The schema requires the identity in a plugin block, so the answer is never written ahead of it.
      it('asks a new project for its identity first, and records both', async () => {
        await fsExtra.remove(configPath());
        generated();
        const inputPluginMetadata = sinon
          .stub(PluginRecordMetadataPrompts.prototype, 'inputPluginMetadata')
          .resolves({ metadata: METADATA });
        sinon.stub(PluginRecordMetadataPrompts.prototype, 'spinnerAccountInfo').callsFake((fn) => fn);
        sinon.stub(ApiService.prototype, 'getAccountInfo').resolves(err(ServiceError.ServerError));
        sinon.stub(PluginRecordMetadataPrompts.prototype, 'accountInfoUnavailable');

        expect((await execute()).isSuccess()).to.be.true;

        expect(inputPluginMetadata.calledBefore(confirmMcp)).to.be.true;
        expect(writtenConfig().plugin).to.include(METADATA);
        expect(writtenConfig().plugin.resources).to.deep.equal({ mcp: { enabled: false } });
        expect(configurationRecorded.calledOnceWithExactly(METADATA, 'off')).to.be.true;
      });

      it('says the identity was saved when a new project escapes the question that follows it', async () => {
        await fsExtra.remove(configPath());
        generated();
        confirmMcp.resolves(undefined);
        sinon.stub(PluginRecordMcpPrompts.prototype, 'mcpCancelled');
        sinon.stub(PluginRecordMetadataPrompts.prototype, 'inputPluginMetadata').resolves({ metadata: METADATA });
        sinon.stub(PluginRecordMetadataPrompts.prototype, 'spinnerAccountInfo').callsFake((fn) => fn);
        sinon.stub(ApiService.prototype, 'getAccountInfo').resolves(err(ServiceError.ServerError));
        sinon.stub(PluginRecordMetadataPrompts.prototype, 'accountInfoUnavailable');

        expect((await execute()).isCancelled()).to.be.true;

        expect(writtenConfig().plugin).to.include(METADATA);
        expect(configurationRecorded.calledOnceWithExactly(METADATA, undefined)).to.be.true;
      });
    });
  });

  describe('generation failures', () => {
    it('reports a source directory it could not zip, without generating', async () => {
      const generatePlugin = sinon.stub(PluginService.prototype, 'generatePlugin');
      const problem: FileProblem = { kind: 'zipFailed', reason: 'EACCES: permission denied' };
      sinon.stub(TempContext.prototype, 'zip').resolves(err(problem));
      const pluginNotGenerated = sinon.stub(PluginGeneratePrompts.prototype, 'pluginNotGenerated');

      expect((await execute()).isFailed()).to.be.true;
      expect(generatePlugin.called).to.be.false;
      expect(pluginNotGenerated.firstCall.args[0]).to.equal(problem);
    });

    it('reports an artifact it cannot expand, with the reason it could not', async () => {
      pluginArchive = Buffer.from('not a zip');
      generated();
      const pluginNotGenerated = sinon.stub(PluginGeneratePrompts.prototype, 'pluginNotGenerated');

      expect((await execute()).isFailed()).to.be.true;
      const problem = pluginNotGenerated.firstCall.args[0];
      expect(problem.kind).to.equal('unzipFailed');
      expect(problem).to.have.property('reason').that.is.not.empty;
    });

    it('falls back to the plain service message for any other failure', async () => {
      sinon.stub(PluginService.prototype, 'generatePlugin').resolves(err(ServiceError.ServerError));
      const pluginNotGenerated = sinon.stub(PluginGeneratePrompts.prototype, 'pluginNotGenerated');

      expect((await execute()).isFailed()).to.be.true;
      expect(pluginNotGenerated.firstCall.args[0]).to.deep.equal({
        kind: 'generationFailed',
        error: ServiceError.ServerError
      });
    });

    it('reports every message the response carries, whatever key it arrived under', async () => {
      // The service assembles one message from every key, so a key the CLI does not know is a line too.
      const error = ServiceError.badRequest('One or more validation errors occurred.\n- a\n- b');
      sinon.stub(PluginService.prototype, 'generatePlugin').resolves(err(error));
      const printed = sinon.stub(log, 'error');

      expect((await execute()).isFailed()).to.be.true;
      expect(printed.lastCall.args[0]).to.equal('One or more validation errors occurred.\n- a\n- b');
    });
  });
});
