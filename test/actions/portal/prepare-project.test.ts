import fs from 'fs';
import os from 'os';
import path from 'path';
import AdmZip from 'adm-zip';
import sinon from 'sinon';
import { expect } from 'chai';
import { err, ok } from 'neverthrow';
import { ActionResult } from '../../../src/actions/action-result';
import { PreparePortalProjectAction } from '../../../src/actions/portal/prepare-project';
import { PortalAuthorizationService } from '../../../src/infrastructure/services/portal-authorization-service';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { FileProblem } from '../../../src/types/file/file-problem';
import { FilePath } from '../../../src/types/file/filePath';
import { PortalArtifacts } from '../../../src/types/portal/portal-artifacts';
import { CommandMetadata } from '../../../src/types/common/command-metadata';
import { ProjectContext } from '../../../src/types/project-context';
import { TempContext } from '../../../src/types/temp-context';
import {
  completeArtifacts,
  fixtureWithConfig,
  PreparePortalProjectStubs,
  stubPreparePortalProject
} from './prepare-project-stubs';

const COMMAND_METADATA: CommandMetadata = { commandName: 'portal generate', shell: 'test' };

// What `portal generate` and `portal serve` both run before either does its own part.
describe('PreparePortalProjectAction', () => {
  afterEach(() => {
    sinon.restore();
  });

  it('stops before signing in when the source is on a network share', async function () {
    if (process.platform !== 'win32') this.skip();
    const shared = stubPreparePortalProject();
    const authorize = sinon.stub(PortalAuthorizationService.prototype, 'authorize').resolves(ok(undefined));
    const onPrepared = sinon.stub();
    const share = new DirectoryPath('\\\\server\\share\\api');

    const result = await new PreparePortalProjectAction(new DirectoryPath(os.tmpdir()), COMMAND_METADATA).execute(
      ProjectContext.in(share),
      { analytics: true },
      'build',
      { onPrepared }
    );

    expect(result.isFailed()).to.be.true;
    expect(shared.prompts.networkShareUnsupported.calledOnceWith(share.join('src'))).to.be.true;
    expect(authorize.called).to.be.false;
    expect(onPrepared.called).to.be.false;
  });

  describe('the build it uploads', () => {
    const FIXTURE = new DirectoryPath(process.cwd()).join('test/resources/portal-inputs/default');
    let shared: PreparePortalProjectStubs;
    let onPrepared: sinon.SinonStub;

    const execute = (analytics = true, project = FIXTURE) =>
      new PreparePortalProjectAction(new DirectoryPath(os.tmpdir()), COMMAND_METADATA).execute(
        ProjectContext.in(project),
        { analytics },
        'build',
        { onPrepared }
      );

    beforeEach(() => {
      shared = stubPreparePortalProject();
      sinon.stub(PortalAuthorizationService.prototype, 'authorize').resolves(ok(undefined));
      onPrepared = sinon.stub().resolves(ActionResult.success());
    });

    it('is src/ with content/ and without static/', async () => {
      let uploaded: string[] = [];
      // Read while the stub runs: the build's temporary directory is gone once the action returns.
      shared.artifacts.callsFake(async (build: FilePath) => {
        uploaded = new AdmZip(build.toString()).getEntries().map((entry) => entry.entryName);
        return ok(completeArtifacts());
      });

      await execute();

      expect(uploaded).to.include.members(['apimatic.json', 'content/index.md']);
      expect(uploaded.filter((entry) => entry.startsWith('static/'))).to.be.empty;
    });

    describe('with both vendors set', () => {
      let root: string;
      const project = () =>
        fixtureWithConfig(FIXTURE, new DirectoryPath(root), (config) => {
          config.portal.insights = {
            analytics: {
              googleTagManager: { containerId: 'GTM-ABC123' },
              googleAnalytics: { measurementId: 'G-ABC123' }
            }
          };
        });

      beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-prepare-'));
      });

      afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
      });

      it('warns that Google Analytics counts page changes, before the artifacts are asked for', async () => {
        await execute(true, project());

        expect(shared.prompts.googleAnalyticsCountsPageChanges.calledOnce).to.be.true;
        expect(shared.prompts.googleAnalyticsCountsPageChanges.calledBefore(shared.artifacts)).to.be.true;
        expect(onPrepared.firstCall.args[1].config.usesGoogleAnalytics()).to.be.true;
      });

      it('prepares the project, and hands on the source, with neither vendor tag and no warning under --no-analytics', async () => {
        await execute(false, project());

        expect(shared.prepare.firstCall.args[1].config.identity().analytics.googleTagManager).to.be.null;
        expect(onPrepared.firstCall.args[1].config.identity().analytics.googleTagManager).to.be.null;
        expect(onPrepared.firstCall.args[1].config.usesGoogleAnalytics()).to.be.false;
        expect(shared.prompts.googleAnalyticsCountsPageChanges.called).to.be.false;
      });
    });

    describe('with a header file holding a <link>', () => {
      let root: string;
      const project = () => {
        const copy = fixtureWithConfig(FIXTURE, new DirectoryPath(root), (config) => {
          config.portal.brand = { ...config.portal.brand, header: 'components/header.html' };
        });
        fs.mkdirSync(path.join(root, 'src', 'components'));
        fs.writeFileSync(
          path.join(root, 'src', 'components', 'header.html'),
          '<nav>Acme</nav>\n<link rel="stylesheet" href="https://fonts.example/inter.css">\n'
        );
        return copy;
      };

      beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-prepare-'));
      });

      afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
      });

      it('warns that it was left out, before the artifacts are asked for', async () => {
        await execute(true, project());

        expect(shared.prompts.htmlNotices.calledOnce).to.be.true;
        const [notices, sourceDirectory] = shared.prompts.htmlNotices.firstCall.args;
        expect(notices.map(({ kind, line, file }) => [kind, line, file.relativeTo(sourceDirectory)])).to.deep.equal([
          ['linkDropped', 2, 'components/header.html']
        ]);
        expect(sourceDirectory.isEqual(new DirectoryPath(root).join('src'))).to.be.true;
        expect(shared.prompts.htmlNotices.calledBefore(shared.artifacts)).to.be.true;
      });
    });

    describe('with no SDK languages', () => {
      let root: string;
      const project = () =>
        fixtureWithConfig(FIXTURE, new DirectoryPath(root), (config) => {
          delete config.languages;
        });

      beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-prepare-'));
      });

      afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
      });

      it('uploads nothing, since the server builds nothing for it, and prepares the project with no artifacts', async () => {
        const buildZip = sinon.spy(ProjectContext.prototype, 'buildZip');

        const result = await execute(true, project());

        expect(result.isSuccess()).to.be.true;
        expect(buildZip.called).to.be.false;
        expect(shared.artifacts.called).to.be.false;
        expect(shared.prepare.firstCall.args[2]).to.deep.equal(PortalArtifacts.none());
        expect(onPrepared.firstCall.args[2]).to.deep.equal(PortalArtifacts.none());
      });

      it('says the portal is built without SDKs, before the run is confirmed', async () => {
        const confirm = sinon.stub().resolves(true);

        await new PreparePortalProjectAction(new DirectoryPath(os.tmpdir()), COMMAND_METADATA).execute(
          ProjectContext.in(project()),
          { analytics: true },
          'build',
          { confirm, onPrepared }
        );

        expect(shared.prompts.buildingWithoutSdks.calledOnce).to.be.true;
        expect(shared.prompts.buildingWithoutSdks.calledBefore(confirm)).to.be.true;
      });
    });

    it('asks the server for the artifacts, and says nothing about SDKs, when the config names a language', async () => {
      await execute();

      expect(shared.artifacts.calledOnce).to.be.true;
      expect(shared.prompts.buildingWithoutSdks.called).to.be.false;
    });

    it('does not warn about Google Analytics when it is not set', async () => {
      await execute();

      expect(shared.prompts.googleAnalyticsCountsPageChanges.called).to.be.false;
    });

    it('reports a source it could not zip, without asking for the artifacts', async () => {
      const problem: FileProblem = { kind: 'zipFailed', reason: 'EBUSY: resource busy or locked' };
      sinon.stub(TempContext.prototype, 'zip').resolves(err(problem));

      const result = await execute();

      expect(result.isFailed()).to.be.true;
      expect(shared.prompts.sourceNotZipped.calledOnceWith(problem, FIXTURE.join('src'))).to.be.true;
      expect(shared.artifacts.called).to.be.false;
      expect(onPrepared.called).to.be.false;
    });
  });
});
