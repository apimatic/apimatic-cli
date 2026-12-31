import fs from 'fs';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { expect } from 'chai';
import { err, ok } from 'neverthrow';
import { PortalServeAction } from '../../../src/actions/portal/serve';
import { PortalServePrompts } from '../../../src/prompts/portal/serve';
import { PortalAuthorizationService } from '../../../src/infrastructure/services/portal-authorization-service';
import { PortalDevServerService } from '../../../src/infrastructure/portal-dev-server-service';
import { PortalProjectService } from '../../../src/infrastructure/portal-project-service';
import { FileWatchService } from '../../../src/infrastructure/file-watch-service';
import { NetworkService } from '../../../src/infrastructure/network-service';
import { LauncherService } from '../../../src/infrastructure/launcher-service';
import { terminal } from '../../../src/infrastructure/terminal';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { FileName } from '../../../src/types/file/fileName';
import { FilePath } from '../../../src/types/file/filePath';
import { UrlPath } from '../../../src/types/file/urlPath';
import { CommandMetadata } from '../../../src/types/common/command-metadata';
import { PortalSource, WatchedSource } from '../../../src/types/portal/portal-source';
import { Language } from '../../../src/types/sdk/generate';
import { PortalSourceContext } from '../../../src/types/portal-source-context';
import { ProjectContext } from '../../../src/types/project-context';
import { completeArtifacts, stubPreparePortalProject } from './prepare-project-stubs';

const COMMAND_METADATA: CommandMetadata = { commandName: 'portal serve', shell: 'test' };
const FIXTURE = new DirectoryPath(process.cwd()).join('test/resources/portal-inputs/default');
const FIXTURE_SOURCE = FIXTURE.join('src');
const PORT = 23513;
const SERVER_URL = new UrlPath('http://127.0.0.1:23513');

describe('PortalServeAction', () => {
  let root: string;
  let prompts: sinon.SinonStubbedInstance<PortalServePrompts>;
  let shared: ReturnType<typeof stubPreparePortalProject>;
  let authorize: sinon.SinonStub;
  let getServerPort: sinon.SinonStub;
  let openUrlInBrowser: sinon.SinonStub;
  let start: sinon.SinonStub;
  let stop: sinon.SinonStub;
  let watchFiles: sinon.SinonStub;
  let watchTree: sinon.SinonStub;
  /** Stands in for the user pressing CTRL+C. */
  let interrupt: () => void;
  /** Stands in for the preview process dying, with what it printed on the way out. */
  let exit: (output: string) => void;

  const execute = (projectDirectory = FIXTURE, openInBrowser = false, analytics = true) =>
    new PortalServeAction(new DirectoryPath(root), COMMAND_METADATA, 'auth-key').execute(
      ProjectContext.in(projectDirectory),
      PORT,
      openInBrowser,
      { analytics }
    );

  /** Stands in for the watch on `directory`, answered by `watching`; any other tree's watch is left alone. */
  const watchTreeAt = (directory: DirectoryPath, watching: { close: sinon.SinonStub; recheck: sinon.SinonStub }) =>
    new Promise<{ onChange: () => Promise<void>; onFailed: (reason: string) => void }>((resolve) => {
      watchTree.callsFake(
        (watched: DirectoryPath, onChange: () => Promise<void>, onFailed: (reason: string) => void) => {
          if (!watched.isEqual(directory)) {
            return ok({ close: sinon.stub().resolves(), recheck: sinon.stub() });
          }
          resolve({ onChange, onFailed });
          return ok(watching);
        }
      );
    });

  /** The reason `report` gave each time it was called for `watched`. */
  const reasonsFor = (report: sinon.SinonStub, watched: WatchedSource['kind']) =>
    report.getCalls().flatMap(({ args: [about, reason] }) => (about.kind === watched ? [reason] : []));

  /** How many saves of `apimatic.json` it said were applied. */
  const appliedSaid = () => prompts.configShown.getCalls().filter(({ args: [shown] }) => shown.applied).length;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-serve-'));

    shared = stubPreparePortalProject();

    prompts = sinon.stub(PortalServePrompts.prototype);
    // The spinner would render to stdout; pass the underlying promise straight through.
    prompts.startPreview.callsFake((fn) => fn);
    sinon.stub(terminal, 'interrupted').returns(
      new Promise<void>((resolve) => {
        interrupt = resolve;
      })
    );

    const exited = new Promise<string>((resolve) => {
      exit = resolve;
    });
    stop = sinon.stub().resolves();
    start = sinon.stub(PortalDevServerService.prototype, 'start').resolves(ok({ url: SERVER_URL, exited, stop }));
    getServerPort = sinon.stub(NetworkService.prototype, 'getServerPort').resolves(PORT);
    openUrlInBrowser = sinon.stub(LauncherService.prototype, 'openUrlInBrowser').resolves();

    authorize = sinon.stub(PortalAuthorizationService.prototype, 'authorize').resolves(ok(undefined));
    // Never a real watch: most tests serve the shared fixture, which nothing may edit.
    watchFiles = sinon
      .stub(FileWatchService.prototype, 'watchFiles')
      .returns(ok({ close: sinon.stub().resolves(), recheck: sinon.stub(), follow: sinon.stub().returns([]) }));
    watchTree = sinon
      .stub(FileWatchService.prototype, 'watchTree')
      .returns(ok({ close: sinon.stub().resolves(), recheck: sinon.stub() }));
  });

  afterEach(() => {
    sinon.restore();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** Writes a page below a `(group)` folder with a `%` in its name, which builds and leaves the preview blank. */
  const writeInGroup = (sourceDirectory: DirectoryPath) => {
    const group = sourceDirectory.join('content', '(100% done)').toString();
    fs.mkdirSync(group, { recursive: true });
    fs.writeFileSync(path.join(group, 'usage.md'), '---\ntitle: Usage\n---\n');
  };

  it('stops before anything else when the installation cannot build a portal', async () => {
    shared.runtimeProblem.returns("The portal build dependency 'vite' is missing from this installation.");

    const result = await execute();

    expect(result.isFailed()).to.be.true;
    expect(
      shared.prompts.runtimeUnsupported.calledOnceWith(
        "The portal build dependency 'vite' is missing from this installation."
      )
    ).to.be.true;
    expect(authorize.called).to.be.false;
  });

  it('fails when the account may not build a portal, without starting the preview', async () => {
    authorize.resolves(err({ kind: 'notEntitled' as const }));

    const result = await execute();

    expect(result.isFailed()).to.be.true;
    expect(shared.prompts.authorizationFailed.calledOnceWith({ kind: 'notEntitled' })).to.be.true;
    expect(getServerPort.called).to.be.false;
    expect(start.called).to.be.false;
  });

  it('reports a source directory it cannot serve, without asking for the artifacts', async () => {
    const empty = new DirectoryPath(root).join('empty');
    fs.mkdirSync(empty.join('src').toString(), { recursive: true });

    const result = await execute(empty);

    expect(result.isFailed()).to.be.true;
    expect(shared.prompts.sourceProblem.firstCall.args[0].kind).to.equal('missingConfig');
    expect(shared.artifacts.called).to.be.false;
    expect(start.called).to.be.false;
  });

  it('does not start with a name that fails only the preview', async () => {
    const project = new DirectoryPath(root).join('project');
    fs.cpSync(FIXTURE_SOURCE.toString(), project.join('src').toString(), { recursive: true });
    writeInGroup(project.join('src'));

    const result = await execute(project);

    expect(result.isFailed()).to.be.true;
    expect(shared.prompts.sourceProblem.firstCall.args[0].kind).to.equal('invalidContent');
    expect(start.called).to.be.false;
  });

  it('serves on a fallback port, and says so, when the requested one is taken', async () => {
    getServerPort.resolves(3000);
    interrupt();

    await execute();

    expect(prompts.usingFallbackPort.calledOnceWith(PORT, 3000)).to.be.true;
    expect(start.firstCall.args[1]).to.equal(3000);
  });

  it('says nothing about the port when the requested one is free', async () => {
    interrupt();

    await execute();

    expect(prompts.usingFallbackPort.called).to.be.false;
    expect(start.firstCall.args[1]).to.equal(PORT);
  });

  it('fails when the preview does not start, showing what it printed', async () => {
    start.resolves(err({ message: 'The portal preview did not start in time.', log: 'EADDRINUSE' }));

    const result = await execute();

    expect(result.isFailed()).to.be.true;
    expect(prompts.startFailed.calledOnceWith('EADDRINUSE')).to.be.true;
    expect(prompts.portalServed.called).to.be.false;
  });

  it('announces the address once the preview is up', async () => {
    interrupt();

    await execute();

    expect(prompts.portalServed.calledOnceWith(SERVER_URL)).to.be.true;
  });

  it('opens the browser only when asked', async () => {
    interrupt();

    await execute(FIXTURE, false);
    expect(openUrlInBrowser.called).to.be.false;

    await execute(FIXTURE, true);
    expect(openUrlInBrowser.calledOnceWith(SERVER_URL)).to.be.true;
  });

  it('stops the preview when the user interrupts', async () => {
    interrupt();

    const result = await execute();

    expect(result.isCancelled()).to.be.true;
    expect(result.getMessage()).to.equal('Stopped');
    expect(prompts.stopping.calledOnce).to.be.true;
    expect(stop.calledOnce).to.be.true;
  });

  it('reports a preview that stops on its own rather than advertising it', async () => {
    exit('Error: the specification vanished');

    const result = await execute();

    expect(result.isFailed()).to.be.true;
    expect(prompts.previewStopped.calledOnceWith('Error: the specification vanished')).to.be.true;
    expect(stop.called).to.be.false;
  });

  // The preview reloads the content itself; the CLI's part is saying what a build would refuse.
  describe('checking a save in the content directory', () => {
    let source: DirectoryPath;
    let watched: Promise<{ onChange: () => Promise<void>; onFailed: (reason: string) => void }>;
    let closeWatch: sinon.SinonStub;
    let recheck: sinon.SinonStub;
    let applyContent: sinon.SinonStub;

    const writeNavigation = (contents: string) =>
      fs.writeFileSync(path.join(source.toString(), 'content/guides/nav.json'), contents);

    /** Runs the preview until `body` is done with it, then stops it as CTRL+C would. */
    const whileServing = async (body: (save: (contents: string) => Promise<void>) => Promise<void>) => {
      const running = execute(new DirectoryPath(root));
      const { onChange } = await watched;
      try {
        await body(async (contents) => {
          writeNavigation(contents);
          await onChange();
        });
      } finally {
        interrupt();
        await running;
      }
    };

    beforeEach(() => {
      source = new DirectoryPath(root).join('src');
      fs.cpSync(FIXTURE_SOURCE.toString(), source.toString(), { recursive: true });

      closeWatch = sinon.stub().resolves();
      recheck = sinon.stub();
      applyContent = sinon.stub(PortalProjectService.prototype, 'applyContent').resolves(ok(undefined));
      watched = watchTreeAt(source.join('content'), { close: closeWatch, recheck });
    });

    // The preview itself turns every page into an HTTP 500 and says nothing.
    it('reports a nav.json saved half typed, as a build would', async () => {
      await whileServing(async (save) => {
        await save('{ "pages": ["intro", ');

        const [problems] = prompts.contentRejected.firstCall.args;
        expect(problems).to.deep.equal([
          { kind: 'invalidNavigation', errors: ['content/guides/nav.json is not valid JSON.'] }
        ]);
      });
    });

    it('reports a name saved while serving that fails only the preview', async () => {
      await whileServing(async (save) => {
        writeInGroup(source);
        await save(JSON.stringify({ pages: ['intro'] }));

        const [[problem]] = prompts.contentRejected.firstCall.args;
        expect(problem.kind).to.equal('unbuildableNames');
      });
    });

    it('reports an entry that matches nothing, which the preview drops without a word', async () => {
      await whileServing(async (save) => {
        await save(JSON.stringify({ pages: ['intro', 'does-not-exist'] }));

        const [[problem]] = prompts.contentRejected.firstCall.args;
        expect(problem.kind === 'invalidNavigation' && problem.errors[0]).to.contain(
          "'does-not-exist' is not a page or folder in this directory."
        );
      });
    });

    it('reports only the save a build refuses, and shows each one it accepts', async () => {
      await whileServing(async (save) => {
        await save(JSON.stringify({ pages: ['intro'] }));
        await save('{');
        await save(JSON.stringify({ pages: ['intro'] }));

        expect(prompts.contentRejected.calledOnce).to.be.true;
        expect(prompts.contentShown.callCount).to.equal(2);
      });
    });

    it('brings the copy in line with a save a build accepts, as checked, and not with one it refuses', async () => {
      await whileServing(async (save) => {
        await save('{ "pages": [');
        expect(applyContent.called).to.be.false;

        const fixed = JSON.stringify({ title: 'Guides', pages: ['intro'] });
        await save(fixed);

        const [projectDirectory, contentDirectory, files] = applyContent.firstCall.args;
        const checked = files.find(
          ({ file }: { file: FilePath }) => file.relativeTo(source) === 'content/guides/nav.json'
        );
        expect(projectDirectory.toString()).to.equal(shared.prepare.firstCall.args[0].toString());
        expect(contentDirectory.toString()).to.equal(source.join('content').toString());
        expect(checked.contents).to.equal(fixed);
      });
    });

    it('says when a save it accepted could not be applied to the preview, and gives no notice for it', async () => {
      applyContent.resolves(err('EACCES: permission denied'));

      await whileServing(async (save) => {
        await save(JSON.stringify({ title: 'Overview', pages: ['intro'] }));

        expect(reasonsFor(prompts.notApplied, 'content')).to.deep.equal(['EACCES: permission denied']);
        expect(prompts.contentShown.called).to.be.false;
      });
    });

    // The fixture's root nav.json names the Home tab 'Overview'.
    it('gives a notice on the save that brings it about, and not on the saves after it', async () => {
      await whileServing(async (save) => {
        await save(JSON.stringify({ title: 'Overview', pages: ['intro'] }));
        await save(JSON.stringify({ title: 'Overview', pages: ['intro', '...'] }));

        const names = prompts.contentShown
          .getCalls()
          .map(({ args: [{ notices }] }) => notices.sharedTabNames.map(({ name }) => name));
        expect(names).to.deep.equal([['Overview'], []]);
      });
    });

    it('checks the content again when an edit to apimatic.json adds or removes a generated tab', async () => {
      const configFile = path.join(source.toString(), 'apimatic.json');
      const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      let saveConfig: (edited: object) => Promise<void> = async () => undefined;
      watchFiles.callsFake((_directory: DirectoryPath, onChange: (saved: FilePath[]) => Promise<void>) => {
        saveConfig = async (edited) => {
          fs.writeFileSync(configFile, JSON.stringify(edited));
          await onChange([new FilePath(source, new FileName('apimatic.json'))]);
        };
        return ok({ close: sinon.stub().resolves(), recheck: sinon.stub(), follow: sinon.stub().returns([]) });
      });
      sinon.stub(PortalProjectService.prototype, 'applyConfig').resolves(ok(true));
      writeNavigation(JSON.stringify({ title: 'Context Plugin', pages: ['intro'] }));

      await whileServing(async () => {
        recheck.resetHistory();
        await saveConfig({ ...config, portal: { ...config.portal, site: { ...config.portal.site, name: 'Renamed' } } });
        expect(recheck.called).to.be.false;

        // A hosted plugin, which the artifacts need not carry, so the preview shows its tab without a restart.
        await saveConfig({ ...config, portal: { ...config.portal, pluginUrl: 'https://plugins.acme.test/calc.zip' } });
        expect(recheck.calledOnce).to.be.true;
        // What the watch does on a recheck: check the content as though it had just been saved.
        await (await watched).onChange();

        const [{ notices }] = prompts.contentShown.lastCall.args;
        expect(notices.sharedTabNames.map(({ name }) => name)).to.deep.equal(['Context Plugin']);

        await saveConfig(config);
        expect(recheck.calledTwice).to.be.true;
      });
    });

    // An editor's swap file would only have the content checked again for nothing.
    it('leaves out of the watch what the build never reads', async () => {
      await whileServing(async () => {
        const isIgnored: (name: string) => boolean = watchTree.firstCall.args[3];

        expect(['.intro.md.swp', '.drafts', 'node_modules'].every(isIgnored)).to.be.true;
        expect(isIgnored('intro.md')).to.be.false;
      });
    });

    // The content is checked before the preview starts, which can take a minute.
    it('checks the content again once it is watched, and stops watching when the preview stops', async () => {
      await whileServing(async () => {
        expect(recheck.calledOnce).to.be.true;
      });

      expect(closeWatch.called).to.be.true;
      expect(closeWatch.calledBefore(prompts.stopping)).to.be.true;
    });

    it('says when the content cannot be watched, and serves regardless', async () => {
      watchTree.returns(err('EMFILE: too many open files'));
      interrupt();

      const result = await execute(new DirectoryPath(root));

      expect(reasonsFor(prompts.notWatched, 'content')).to.deep.equal(['EMFILE: too many open files']);
      expect(result.isCancelled()).to.be.true;
    });

    it('tells the user when the content stops being watched', async () => {
      await whileServing(async () => {
        (await watched).onFailed('EPERM: operation not permitted');

        expect(reasonsFor(prompts.watchFailed, 'content')).to.deep.equal(['EPERM: operation not permitted']);
      });
    });

    it('says when a save could not be checked, rather than dropping it', async () => {
      sinon.stub(PortalSourceContext.prototype, 'resolveContent').rejects(new Error('EIO: i/o error'));

      await whileServing(async (save) => {
        await save(JSON.stringify({ pages: ['intro'] }));

        expect(reasonsFor(prompts.notChecked, 'content')).to.deep.equal(['EIO: i/o error']);
      });
    });

    // A check still running would otherwise report after the terminal says the preview stopped.
    it('stops watching before saying that the preview stopped on its own', async () => {
      const running = execute(new DirectoryPath(root));
      await watched;
      exit('Error: out of memory');

      expect((await running).isFailed()).to.be.true;
      expect(closeWatch.calledBefore(prompts.previewStopped)).to.be.true;
    });

    it('watches no content when there is no content directory', async () => {
      fs.rmSync(path.join(source.toString(), 'content'), { recursive: true });
      interrupt();

      await execute(new DirectoryPath(root));

      const watchedDirectories = watchTree.getCalls().map(({ args: [directory] }) => directory.toString());
      expect(watchedDirectories).to.deep.equal([source.join('spec').toString()]);
    });
  });

  // The preview reloads a saved specification itself; the CLI's part is saying what a build would refuse.
  describe('checking a save in the spec directory', () => {
    let source: DirectoryPath;
    let watched: Promise<{ onChange: () => Promise<void>; onFailed: (reason: string) => void }>;
    let closeWatch: sinon.SinonStub;
    let recheck: sinon.SinonStub;
    let written: string;

    const specFile = (name: string) => path.join(source.toString(), 'spec', name);
    const writeSpec = (name: string, contents: string) => fs.writeFileSync(specFile(name), contents);
    const halfWritten = () => writeSpec('Apimatic-Calculator.json', written.slice(0, written.length / 2));
    const restored = () => writeSpec('Apimatic-Calculator.json', written);

    /** Runs the preview until `body` is done with it, then stops it as CTRL+C would. */
    const whileServing = async (body: (saved: () => Promise<void>) => Promise<void>) => {
      const running = execute(new DirectoryPath(root));
      const { onChange } = await watched;
      try {
        await body(onChange);
      } finally {
        interrupt();
        await running;
      }
    };

    beforeEach(() => {
      source = new DirectoryPath(root).join('src');
      fs.cpSync(FIXTURE_SOURCE.toString(), source.toString(), { recursive: true });
      written = fs.readFileSync(specFile('Apimatic-Calculator.json'), 'utf8');

      closeWatch = sinon.stub().resolves();
      recheck = sinon.stub();
      watched = watchTreeAt(source.join('spec'), { close: closeWatch, recheck });
    });

    // The preview itself leaves the document's reference out, and says nothing.
    it('reports a document saved half written, as a build would', async () => {
      await whileServing(async (saved) => {
        halfWritten();
        await saved();

        const [problem, sourceDirectory] = prompts.specRejected.firstCall.args;
        expect(problem.kind === 'unreadableSpec' && problem.file.relativeTo(source)).to.equal(
          'spec/Apimatic-Calculator.json'
        );
        expect(sourceDirectory.isEqual(source)).to.be.true;
      });
    });

    it('reports a file a document refers to that is not there', async () => {
      const document = JSON.parse(written);
      document.components.schemas.Pet = { $ref: './schemas/Pet.yaml' };

      await whileServing(async (saved) => {
        writeSpec('Apimatic-Calculator.json', JSON.stringify(document));
        await saved();

        const [problem] = prompts.specRejected.firstCall.args;
        expect(problem.kind === 'missingSpecReference' && problem.missing.relativeTo(source)).to.equal(
          'spec/schemas/Pet.yaml'
        );
      });
    });

    it('reports only the save a build refuses, and shows each one it accepts', async () => {
      await whileServing(async (saved) => {
        await saved();
        halfWritten();
        await saved();
        restored();
        await saved();

        expect(prompts.specRejected.calledOnce).to.be.true;
        expect(prompts.specsShown.callCount).to.equal(2);
      });
    });

    it('warns once that a document added needs a restart, and says once that nothing differs when it is taken out', async () => {
      await whileServing(async (saved) => {
        writeSpec(
          'orders.json',
          JSON.stringify({ openapi: '3.0.0', info: { title: 'Orders', version: '1' }, paths: {} })
        );
        await saved();
        await saved();

        const changes = () => prompts.specsShown.getCalls().flatMap(({ args: [{ change }] }) => change ?? []);
        expect(changes()).to.have.length(1);
        const [change] = changes();
        expect(change.added.map((file) => file.relativeTo(source))).to.deep.equal(['spec/orders.json']);
        expect(change.removed).to.be.empty;

        fs.rmSync(specFile('orders.json'));
        await saved();
        await saved();

        expect(changes()).to.have.length(2);
        expect(changes()[1]).to.deep.equal({ added: [], removed: [] });
      });
    });

    // An editor's swap file would only have the specifications checked again for nothing.
    it("leaves dot files, as an editor's swap file is, and node_modules out of the watch", async () => {
      await whileServing(async () => {
        const call = watchTree.getCalls().find(({ args: [directory] }) => directory.isEqual(source.join('spec')));
        const isIgnored: (name: string) => boolean = call?.args[3];

        expect(['.Apimatic-Calculator.json.swp', 'node_modules'].every(isIgnored)).to.be.true;
        expect(isIgnored('Apimatic-Calculator.json')).to.be.false;
      });
    });

    // The specifications are read before the preview starts, which can take a minute.
    it('checks the specifications again once they are watched, and stops watching when the preview stops', async () => {
      await whileServing(async () => {
        expect(recheck.calledOnce).to.be.true;
      });

      expect(closeWatch.calledBefore(prompts.stopping)).to.be.true;
    });

    it('says when the specifications cannot be watched, and serves regardless', async () => {
      watchTree.returns(err('EMFILE: too many open files'));
      interrupt();

      const result = await execute(new DirectoryPath(root));

      expect(reasonsFor(prompts.notWatched, 'spec')).to.deep.equal(['EMFILE: too many open files']);
      expect(result.isCancelled()).to.be.true;
    });

    it('tells the user when the specifications stop being watched', async () => {
      await whileServing(async () => {
        (await watched).onFailed('EPERM: operation not permitted');

        expect(reasonsFor(prompts.watchFailed, 'spec')).to.deep.equal(['EPERM: operation not permitted']);
      });
    });

    it('says when a save could not be checked, rather than dropping it', async () => {
      sinon.stub(PortalSourceContext.prototype, 'resolveSpecs').rejects(new Error('EIO: i/o error'));

      await whileServing(async (saved) => {
        await saved();

        expect(reasonsFor(prompts.notChecked, 'spec')).to.deep.equal(['EIO: i/o error']);
      });
    });
  });

  /**
   * Edits to `apimatic.json` while the preview runs. The watcher is stood in for, so a save is
   * a call the test makes; everything behind it -- reading the file, the rules, writing the
   * preview's files -- is the real thing, on a copy of the fixture.
   */
  describe('re-applying apimatic.json', () => {
    let source: DirectoryPath;
    let save: (config: object) => Promise<void>;
    let watched: Promise<{ onChange: () => Promise<void>; onFailed: (reason: string) => void }>;
    let closeWatch: sinon.SinonStub;
    let recheck: sinon.SinonStub;
    let follow: sinon.SinonStub;
    let projectDirectory: DirectoryPath;

    const originalConfig = () =>
      JSON.parse(fs.readFileSync(path.join(FIXTURE_SOURCE.toString(), 'apimatic.json'), 'utf8'));
    const readProject = (relative: string) => fs.readFileSync(path.join(projectDirectory.toString(), relative), 'utf8');
    const writeConfig = (config: object) =>
      fs.writeFileSync(path.join(source.toString(), 'apimatic.json'), JSON.stringify(config));

    /** Runs the preview until `body` is done with it, then stops it as CTRL+C would. */
    const whileServing = async (body: () => Promise<void>, analytics = true) => {
      const running = execute(new DirectoryPath(root), false, analytics);
      const { onChange } = await watched;
      save = async (config: object) => {
        writeConfig(config);
        await onChange();
      };
      try {
        await body();
      } finally {
        interrupt();
        await running;
      }
    };

    beforeEach(() => {
      source = new DirectoryPath(root).join('src');
      fs.cpSync(FIXTURE_SOURCE.toString(), source.toString(), { recursive: true });

      // `prepare` is stubbed above; this one writes the files an edit can change, as a real one
      // would, so the test can see what an edit changes.
      (PortalProjectService.prototype.prepare as sinon.SinonStub).callsFake(
        async (directory: DirectoryPath, portal: PortalSource) => {
          projectDirectory = directory;
          fs.mkdirSync(path.join(directory.toString(), 'src/styles'), { recursive: true });
          (await new PortalProjectService().applyConfig(directory, portal))._unsafeUnwrap();
          return ok({
            projectDirectory: directory,
            viteBinary: new FilePath(directory, new FileName('vite.js')),
            contentSource: portal.contentDirectory
          });
        }
      );

      closeWatch = sinon.stub().resolves();
      recheck = sinon.stub();
      follow = sinon.stub().returns([]);
      const configFile = new FilePath(source, new FileName('apimatic.json'));
      watched = new Promise((resolve) => {
        watchFiles.callsFake(
          (
            directory: DirectoryPath,
            onChange: (saved: FilePath[]) => Promise<void>,
            onFailed: (file: FilePath, reason: string) => void
          ) => {
            expect(directory.toString()).to.equal(source.toString());
            resolve({ onChange: () => onChange([configFile]), onFailed: (reason) => onFailed(configFile, reason) });
            return ok({ close: closeWatch, recheck, follow });
          }
        );
      });
    });

    it('follows apimatic.json alone when it names no header or footer file', async () => {
      await whileServing(async () => {
        expect(follow.calledOnce).to.be.true;
        expect(follow.firstCall.args[0].map((file: FilePath) => file.relativeTo(source))).to.deep.equal([
          'apimatic.json'
        ]);
      });
    });

    it('stops watching when the preview stops, before saying it stops', async () => {
      await whileServing(async () => {
        expect(closeWatch.called).to.be.false;
      });

      expect(closeWatch.called).to.be.true;
      expect(closeWatch.calledBefore(prompts.stopping)).to.be.true;
    });

    // The file is read before the preview starts, which can take a minute.
    it('reads the file again once it is watched, for a save made while the preview started', async () => {
      const exited = new Promise<string>(() => undefined);
      start.callsFake(async () => {
        const config = originalConfig();
        config.portal.brand.colors = { primary: '#1d4ed8' };
        writeConfig(config);
        return ok({ url: SERVER_URL, exited, stop });
      });

      await whileServing(async () => {
        expect(recheck.calledOnce).to.be.true;
        // What the watch does on a recheck: handle the file as though it had just been saved.
        await (await watched).onChange();

        expect(readProject('src/styles/theme.css')).to.contain('--color-fd-primary: #1d4ed8;');
        expect(appliedSaid()).to.equal(1);
      });
    });

    it('rewrites both of the preview’s files for a brand change, and says so', async () => {
      await whileServing(async () => {
        const config = originalConfig();
        config.portal.brand.colors = { primary: '#1d4ed8' };
        config.portal.site.name = 'Renamed API';

        await save(config);

        expect(readProject('src/styles/theme.css')).to.contain('--color-fd-primary: #1d4ed8;');
        expect(JSON.parse(readProject('portal.identity.json')).name).to.equal('Renamed API');
        expect(appliedSaid()).to.equal(1);
      });
    });

    // `sdk publish` and `plugin generate` rewrite the whole file to change their own block, and a
    // key kept by hand beside a language is read by nothing the preview shows.
    it('applies nothing, and says nothing, for a change outside what the preview shows', async () => {
      await whileServing(async () => {
        const before = [readProject('portal.identity.json'), readProject('generated/sdks/typescript.mdx')];

        await save({ ...originalConfig(), languages: { typescript: { notes: 'kept by hand' } } });

        expect([readProject('portal.identity.json'), readProject('generated/sdks/typescript.mdx')]).to.deep.equal(
          before
        );
        expect(appliedSaid()).to.equal(0);
        expect(prompts.configRejected.called).to.be.false;
      });
    });

    // What `sdk publish` writes: where the SDK went, which its card and page show.
    it('shows a release recorded while it runs', async () => {
      await whileServing(async () => {
        const config = originalConfig();
        config.languages.typescript = {
          publishing: {
            source: { repositoryUrl: 'https://github.com/acme/calc-ts' },
            package: { version: '1.0.0' },
            packageConfiguration: { name: 'calc' }
          }
        };

        await save(config);

        expect(readProject('generated/sdks/typescript.mdx')).to.contain(
          'packageUrl="https://www.npmjs.com/package/calc"'
        );
        expect(readProject('generated/sdks/index.mdx')).to.contain('install="npm install calc"');
        expect(appliedSaid()).to.equal(1);
      });
    });

    describe('against the artifacts the preview started with', () => {
      const projectHas = (relative: string) => fs.existsSync(path.join(projectDirectory.toString(), relative));

      // What a run for the fixture delivers: its one language, and no plugin.
      beforeEach(() => shared.artifacts.resolves(ok(completeArtifacts(['typescript'], { plugin: false }))));

      it('refuses a language added, which needs its SDK fetched, and hears it accepted once removed again', async () => {
        await whileServing(async () => {
          const config = originalConfig();
          config.languages.python = {};

          await save(config);

          expect(
            prompts.editNeedsRestart.calledOnceWith({
              sdks: [Language.PYTHON],
              sdkDocs: [Language.PYTHON],
              plugin: false
            })
          ).to.be.true;
          expect(projectHas('generated/sdks/python.mdx')).to.be.false;
          expect(appliedSaid()).to.equal(0);

          await save(originalConfig());

          expect(appliedSaid()).to.equal(1);
        });
      });

      it('refuses a plugin block added, whose plugin the preview has no copy of', async () => {
        await whileServing(async () => {
          await save({ ...originalConfig(), plugin: { pluginId: 'calc', pluginVersion: '0.1.0' } });

          expect(prompts.editNeedsRestart.calledOnceWith({ sdks: [], sdkDocs: [], plugin: true })).to.be.true;
          expect(projectHas('generated/context-plugin/index.mdx')).to.be.false;
        });
      });

      it('applies a plugin hosted elsewhere, which needs nothing fetched', async () => {
        await whileServing(async () => {
          const config = originalConfig();
          config.portal.pluginUrl = 'https://plugins.acme.test/calc.zip';

          await save(config);

          expect(readProject('generated/context-plugin/index.mdx')).to.contain('Context Plugin');
          expect(prompts.editNeedsRestart.called).to.be.false;
          expect(appliedSaid()).to.equal(1);
        });
      });

      it('applies a language removed, deleting its page', async () => {
        shared.artifacts.resolves(ok(completeArtifacts(['typescript', 'python'], { plugin: false })));
        writeConfig({ ...originalConfig(), languages: { typescript: {}, python: {} } });

        await whileServing(async () => {
          expect(projectHas('generated/sdks/python.mdx')).to.be.true;

          await save(originalConfig());

          expect(projectHas('generated/sdks/python.mdx')).to.be.false;
          expect(appliedSaid()).to.equal(1);
        });
      });

      it('refuses the first language added to a portal started without one, which fetched nothing', async () => {
        const withoutLanguages = originalConfig();
        delete withoutLanguages.languages;
        writeConfig(withoutLanguages);

        await whileServing(async () => {
          expect(shared.artifacts.called).to.be.false;
          expect(shared.prompts.buildingWithoutSdks.calledOnce).to.be.true;

          await save(originalConfig());

          expect(
            prompts.editNeedsRestart.calledOnceWith({
              sdks: [Language.TYPESCRIPT],
              sdkDocs: [Language.TYPESCRIPT],
              plugin: false
            })
          ).to.be.true;
          expect(projectHas('generated/sdks')).to.be.false;
        });
      });

      // The samples and downloads are written once, at start (apimatic/apimatic-io#2361).
      it('applies the last language removed, deleting the SDKs folder, and leaves its samples and download', async () => {
        await whileServing(async () => {
          fs.writeFileSync(path.join(projectDirectory.toString(), 'code-samples.json'), '{}');
          fs.mkdirSync(path.join(projectDirectory.toString(), 'downloads/sdk'), { recursive: true });
          fs.writeFileSync(path.join(projectDirectory.toString(), 'downloads/sdk/typescript.zip'), '');
          const withoutLanguages = originalConfig();
          delete withoutLanguages.languages;

          await save(withoutLanguages);

          expect(projectHas('generated/sdks')).to.be.false;
          expect(projectHas('code-samples.json')).to.be.true;
          expect(projectHas('downloads/sdk/typescript.zip')).to.be.true;
          expect(prompts.editNeedsRestart.called).to.be.false;
          expect(shared.prompts.buildingWithoutSdks.called).to.be.false;
          expect(appliedSaid()).to.equal(1);
        });
      });
    });

    it('refuses a favicon edited to a missing file as a build would, keeping the last good files', async () => {
      await whileServing(async () => {
        const before = [readProject('portal.identity.json'), readProject('src/styles/theme.css')];
        const config = originalConfig();
        config.portal.brand.favicon = 'static/missing.ico';

        await save(config);

        const [problem, directory] = prompts.configRejected.firstCall.args;
        expect(problem.kind).to.equal('missingStaticFiles');
        const files = problem.kind === 'missingStaticFiles' ? problem.files : [];
        expect(files.map((file) => file.relativeTo(source))).to.deep.equal(['static/missing.ico']);
        expect(directory.toString()).to.equal(source.toString());
        expect([readProject('portal.identity.json'), readProject('src/styles/theme.css')]).to.deep.equal(before);
      });
    });

    it('reports an invalid edit, keeps the last good files, and hears it accepted once it is fixed back', async () => {
      await whileServing(async () => {
        const before = [readProject('portal.identity.json'), readProject('src/styles/theme.css')];
        const broken = originalConfig();
        broken.portal.brand.colorMode = 'sepia';
        broken.portal.site.name = 'Renamed API';

        await save(broken);
        expect(prompts.configRejected.firstCall.args[0].kind).to.equal('invalidConfig');
        expect(appliedSaid()).to.equal(0);
        expect([readProject('portal.identity.json'), readProject('src/styles/theme.css')]).to.deep.equal(before);

        await save(originalConfig());
        expect(appliedSaid()).to.equal(1);
      });
    });

    it('reports a file removed while the preview runs', async () => {
      await whileServing(async () => {
        fs.rmSync(path.join(source.toString(), 'apimatic.json'));
        await (await watched).onChange();

        expect(prompts.configRejected.firstCall.args[0]).to.deep.equal({ kind: 'missingConfig' });
      });
    });

    // Vite reads its public directory once, and one missing at startup is served as none.
    it('says once that the files of a static directory made while it runs need a restart', async () => {
      fs.rmSync(path.join(source.toString(), 'static'), { recursive: true });
      const config = originalConfig();
      delete config.portal.brand;
      writeConfig(config);

      await whileServing(async () => {
        fs.mkdirSync(path.join(source.toString(), 'static'));
        fs.writeFileSync(path.join(source.toString(), 'static', 'logo.png'), 'x');
        const branded = { ...config, portal: { ...config.portal, brand: { logo: 'static/logo.png' } } };

        await save(branded);
        await save({ ...branded, portal: { ...branded.portal, ai: { pageActions: false } } });

        expect(prompts.staticDirectoryNotServed.calledOnce).to.be.true;
        expect(prompts.staticDirectoryNotServed.firstCall.args[0].toString()).to.equal(source.toString());
        expect(JSON.parse(readProject('portal.identity.json')).logo).to.deep.equal({
          light: '/logo.png',
          dark: '/logo.png'
        });
      });
    });

    it('says nothing of the static directory when it was there at startup', async () => {
      await whileServing(async () => {
        // The logo is in the static directory, which the fixture has.
        const config = originalConfig();
        config.portal.site.name = 'Renamed API';

        await save(config);

        expect(prompts.staticDirectoryNotServed.called).to.be.false;
        expect(appliedSaid()).to.equal(1);
      });
    });

    it('leaves the vendor tags and the events out of the project and of each rewrite under --no-analytics', async () => {
      const applyConfig = sinon.spy(PortalProjectService.prototype, 'applyConfig');
      const config = originalConfig();
      config.portal.insights = { analytics: { googleTagManager: { containerId: 'GTM-ABC123' } } };
      writeConfig(config);

      await whileServing(async () => {
        config.portal.site.name = 'Renamed API';
        await save(config);
      }, false);

      for (const { config: applied } of [shared.prepare.firstCall.args[1], applyConfig.lastCall.args[1]]) {
        expect(applied.identity().analytics.googleTagManager).to.be.null;
        expect(applied.identity().analytics.events).to.equal('off');
      }
    });

    it('leaves the analytics and marketing scripts out of the project and of each rewrite under --no-analytics', async () => {
      const applyConfig = sinon.spy(PortalProjectService.prototype, 'applyConfig');
      const at = (name: string) => `https://cdn.example.com/${name}.js`;
      const config = originalConfig();
      config.portal.scripts = [
        { src: at('banner'), category: 'necessary' },
        { src: at('counter'), category: 'analytics' }
      ];
      writeConfig(config);

      await whileServing(async () => {
        config.portal.scripts.push(
          { src: at('pixel'), category: 'marketing' },
          { src: at('chat'), category: 'functional' }
        );
        await save(config);
      }, false);

      expect(shared.prepare.firstCall.args[1].config.identity().scripts).to.deep.equal([{ src: at('banner') }]);
      expect(applyConfig.lastCall.args[1].config.identity().scripts).to.deep.equal([
        { src: at('banner') },
        { src: at('chat') }
      ]);
    });

    it('reports a change it could not write to the preview', async () => {
      await whileServing(async () => {
        sinon.stub(PortalProjectService.prototype, 'applyConfig').resolves(err('EACCES: permission denied'));
        const config = originalConfig();
        config.portal.site.name = 'Renamed API';

        await save(config);

        expect(reasonsFor(prompts.notApplied, 'files')).to.deep.equal(['EACCES: permission denied']);
        expect(appliedSaid()).to.equal(0);
      });
    });

    it('reports a fault it did not expect while re-reading the file, and keeps watching', async () => {
      await whileServing(async () => {
        const resolveSettings = sinon
          .stub(PortalSourceContext.prototype, 'resolveSettings')
          .rejects(new Error('EBUSY: resource busy or locked'));
        const config = originalConfig();
        config.portal.site.name = 'Renamed API';

        await save(config);

        expect(reasonsFor(prompts.notChecked, 'files')).to.deep.equal(['EBUSY: resource busy or locked']);
        resolveSettings.restore();
        await save(config);
        expect(appliedSaid()).to.equal(1);
      });
    });

    it('tells the user when the file stops being watched', async () => {
      await whileServing(async () => {
        (await watched).onFailed('EPERM: operation not permitted');

        expect(reasonsFor(prompts.watchFailed, 'files')).to.deep.equal(['EPERM: operation not permitted']);
      });
    });

    it('tells the user when the file cannot be watched, and serves regardless', async () => {
      watchFiles.returns(err('EMFILE: too many open files'));
      interrupt();

      const result = await execute(new DirectoryPath(root));

      expect(reasonsFor(prompts.notWatched, 'files')).to.deep.equal(['EMFILE: too many open files']);
      expect(result.isCancelled()).to.be.true;
    });
  });

  // Held to a build's rules with `apimatic.json`, which names it, and watched with it.
  describe('re-applying a header file', () => {
    let source: DirectoryPath;
    let projectDirectory: DirectoryPath;
    let headerFile: FilePath;
    /** The handler of the one watch, once it is open. */
    let watching: Promise<(saved: FilePath[]) => Promise<void>>;
    let follow: sinon.SinonStub;
    let recheck: sinon.SinonStub;
    let closeWatch: sinon.SinonStub;

    const readFrame = () =>
      JSON.parse(fs.readFileSync(path.join(projectDirectory.toString(), 'portal.frame.json'), 'utf8'));
    const inSource = (relative: string) => FilePath.resolve(source, relative);
    /** What the watch was last told to follow, each from `src`. */
    const followed = (): string[] => follow.lastCall.args[0].map((file: FilePath) => file.relativeTo(source));
    /** Stands in for the watch reporting these files of `src` as saved together. */
    const saved = async (...files: string[]) => (await watching)(files.map(inSource));
    const saveHeader = async (html: string) => {
      fs.writeFileSync(headerFile.toString(), html);
      await saved('components/header.html');
    };
    const editConfig = (edit: (config: { portal: { site: { name: string }; brand: { header: string } } }) => void) => {
      const configFile = path.join(root, 'src', 'apimatic.json');
      const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      edit(config);
      fs.writeFileSync(configFile, JSON.stringify(config));
    };
    const saveConfig = async (edit: Parameters<typeof editConfig>[0]) => {
      editConfig(edit);
      await saved('apimatic.json');
    };
    /** The names of the files each call that said a save was applied named as saved. */
    const appliedTo = (): string[][] =>
      prompts.configShown
        .getCalls()
        .filter(({ args: [shown] }) => shown.applied)
        .map(({ args: [, about] }) =>
          about.kind === 'files' ? about.files.map((file: FilePath) => file.name().toString()) : [about.kind]
        );

    const whileServing = async (body: () => Promise<void>) => {
      const running = execute(new DirectoryPath(root));
      await watching;
      try {
        await body();
      } finally {
        interrupt();
        await running;
      }
    };

    beforeEach(() => {
      source = new DirectoryPath(root).join('src');
      fs.cpSync(FIXTURE_SOURCE.toString(), source.toString(), { recursive: true });
      const configFile = path.join(source.toString(), 'apimatic.json');
      const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      config.portal.brand = { ...config.portal.brand, header: 'components/header.html' };
      fs.writeFileSync(configFile, JSON.stringify(config));
      fs.mkdirSync(path.join(source.toString(), 'components'));
      headerFile = new FilePath(source.join('components'), new FileName('header.html'));
      fs.writeFileSync(headerFile.toString(), '<nav>Acme</nav>');

      (PortalProjectService.prototype.prepare as sinon.SinonStub).callsFake(
        async (directory: DirectoryPath, portal: PortalSource) => {
          projectDirectory = directory;
          fs.mkdirSync(path.join(directory.toString(), 'src/styles'), { recursive: true });
          (await new PortalProjectService().applyConfig(directory, portal))._unsafeUnwrap();
          return ok({
            projectDirectory: directory,
            viteBinary: new FilePath(directory, new FileName('vite.js')),
            contentSource: portal.contentDirectory
          });
        }
      );

      follow = sinon.stub().returns([]);
      recheck = sinon.stub();
      closeWatch = sinon.stub().resolves();
      watching = new Promise((resolve) => {
        watchFiles.callsFake((_directory: DirectoryPath, onChange: (saved: FilePath[]) => Promise<void>) => {
          resolve(onChange);
          return ok({ close: closeWatch, recheck, follow });
        });
      });
    });

    // From `src`, which stays: the folder the file is in may be made after the setting, or taken away and made again.
    it('follows the file with apimatic.json, from src, and stops watching when the preview stops', async () => {
      await whileServing(async () => {
        expect(watchFiles.calledOnce).to.be.true;
        expect(watchFiles.firstCall.args[0].toString()).to.equal(source.toString());
        expect(followed()).to.deep.equal(['apimatic.json', 'components/header.html']);
      });

      expect(closeWatch.calledBefore(prompts.stopping)).to.be.true;
    });

    // The preview has read both before the watch opens, so one run at its start covers them.
    it('checks both at the start with one run', async () => {
      await whileServing(async () => {
        expect(recheck.calledOnce).to.be.true;
      });
    });

    it('handles a Save All of apimatic.json and the file as one run, and names both files', async () => {
      await whileServing(async () => {
        const resolveConfig = sinon.spy(PortalSourceContext.prototype, 'resolveConfig');
        fs.writeFileSync(headerFile.toString(), '<nav>Acme, saved</nav>');
        editConfig((config) => {
          config.portal.site.name = 'Renamed API';
        });

        await saved('apimatic.json', 'components/header.html');

        expect(resolveConfig.calledOnce).to.be.true;
        expect(readFrame().header).to.equal('<nav>Acme, saved</nav>');
        expect(appliedTo()).to.deep.equal([['apimatic.json', 'header.html']]);
      });
    });

    it('tells the refusal of a Save All once', async () => {
      await whileServing(async () => {
        fs.writeFileSync(headerFile.toString(), '<nav>Acme</nav>\n<script>menu()</script>');
        editConfig((config) => {
          config.portal.site.name = 'Renamed API';
        });

        await saved('apimatic.json', 'components/header.html');

        expect(prompts.configRejected.calledOnce).to.be.true;
      });
    });

    // Vite reads its public directory once: an image in one made while the preview runs is not served.
    it('says that a static directory made while it runs needs a restart, for a file the header loads', async () => {
      fs.rmSync(path.join(source.toString(), 'static'), { recursive: true });
      const configFile = path.join(source.toString(), 'apimatic.json');
      const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      config.portal.brand = { header: 'components/header.html' };
      fs.writeFileSync(configFile, JSON.stringify(config));

      await whileServing(async () => {
        fs.mkdirSync(path.join(source.toString(), 'static', 'images'), { recursive: true });
        fs.writeFileSync(path.join(source.toString(), 'static', 'images', 'mark.png'), 'x');

        await saveHeader('<img src="/images/mark.png" alt="Acme">');

        expect(prompts.staticDirectoryNotServed.calledOnce).to.be.true;
        expect(appliedTo()).to.deep.equal([['header.html']]);
      });
    });

    it('shows a save, and names the file that was saved', async () => {
      await whileServing(async () => {
        await saveHeader('<nav>Acme <a href="/guides">Guides</a></nav>');

        expect(readFrame().header).to.equal('<nav>Acme <a href="/guides">Guides</a></nav>');
        expect(appliedTo()).to.deep.equal([['header.html']]);
      });
    });

    it('reports a save a build refuses, keeps what it showed, and says when it is fixed', async () => {
      await whileServing(async () => {
        await saveHeader('<nav>Acme</nav>\n<script>menu()</script>');

        expect(prompts.configRejected.calledOnce).to.be.true;
        expect(prompts.configRejected.firstCall.args[0]).to.deep.include({ kind: 'invalidHtml' });
        expect(readFrame().header).to.equal('<nav>Acme</nav>');
        expect(appliedTo()).to.be.empty;

        await saveHeader('<nav>Acme</nav>');

        expect(appliedTo()).to.have.length(1);
      });
    });

    it('gives the notices a save brings with it', async () => {
      await whileServing(async () => {
        await saveHeader('<link rel="stylesheet" href="https://acme.com/site.css">\n<nav>Acme</nav>');

        const [shown] = prompts.configShown.lastCall.args;
        expect(shown.notices.map(({ kind, line }) => [kind, line])).to.deep.equal([['linkDropped', 1]]);
      });
    });

    // A save that fixes a stylesheet, or makes one that is missing, is heard only if the stylesheet is followed.
    it('follows a stylesheet the header links, though a build refuses it, and shows a save of it', async () => {
      await whileServing(async () => {
        const stylesheet = path.join(source.toString(), 'static', 'css', 'site.css');
        fs.mkdirSync(path.dirname(stylesheet), { recursive: true });
        fs.writeFileSync(stylesheet, '.bar { color: red');

        await saveHeader('<link rel="stylesheet" href="/css/site.css"><nav class="bar">Acme</nav>');

        expect(prompts.configRejected.calledOnce).to.be.true;
        expect(followed()).to.deep.equal(['apimatic.json', 'components/header.html', 'static/css/site.css']);

        fs.writeFileSync(stylesheet, '.bar { color: red }');
        await saved('static/css/site.css');

        expect(readFrame().header).to.equal('<style>.bar { color: red }</style><nav class="bar">Acme</nav>');
        expect(appliedTo()).to.deep.equal([['site.css']]);
      });
    });

    it('follows the file apimatic.json names instead, and shows its saves', async () => {
      await whileServing(async () => {
        const other = new FilePath(headerFile.directory(), new FileName('other.html'));
        fs.writeFileSync(other.toString(), '<nav>Other</nav>');

        await saveConfig((config) => {
          config.portal.brand.header = 'components/other.html';
        });

        expect(followed()).to.deep.equal(['apimatic.json', 'components/other.html']);
        expect(readFrame().header).to.equal('<nav>Other</nav>');
        fs.writeFileSync(other.toString(), '<nav>Other, saved</nav>');
        await saved('components/other.html');
        expect(readFrame().header).to.equal('<nav>Other, saved</nav>');
        expect(appliedTo()).to.deep.equal([['apimatic.json'], ['other.html']]);
      });
    });

    // The fix is then a save of the file itself, which is heard only if the file is followed.
    it('follows the file a refused apimatic.json names, and shows it once it is there', async () => {
      await whileServing(async () => {
        await saveConfig((config) => {
          config.portal.brand.header = 'components/nav.html';
        });

        expect(prompts.configRejected.calledOnce).to.be.true;
        expect(prompts.configRejected.firstCall.args[0]).to.deep.include({ kind: 'missingStaticFiles' });
        expect(followed()).to.deep.equal(['apimatic.json', 'components/nav.html']);
        // The save that names the file reads it: a run asked for on following it would tell the refusal twice.
        expect(recheck.calledOnce).to.be.true;
        expect(readFrame().header).to.equal('<nav>Acme</nav>');

        const nav = new FilePath(headerFile.directory(), new FileName('nav.html'));
        fs.writeFileSync(nav.toString(), '<nav>Nav</nav>');
        await saved('components/nav.html');

        expect(readFrame().header).to.equal('<nav>Nav</nav>');
        expect(appliedTo()).to.deep.equal([['nav.html']]);
      });
    });

    it('tells the user of a file it cannot begin to watch, and why', async () => {
      follow.returns([{ file: headerFile, reason: 'EMFILE: too many open files' }]);

      await whileServing(async () => {
        const [about, reason] = prompts.notWatched.firstCall.args;
        expect(
          about.kind === 'files' ? about.files.map((file: FilePath) => file.relativeTo(source)) : []
        ).to.deep.equal(['components/header.html']);
        expect(reason).to.equal('EMFILE: too many open files');
      });
    });
  });
});
