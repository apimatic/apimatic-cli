import { Buffer } from 'node:buffer';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'node:stream';
import AdmZip from 'adm-zip';
import { expect } from 'chai';
import { err, ok } from 'neverthrow';
import sinon from 'sinon';
import { MockServeAction, MockServeOptions } from '../../../src/actions/mock/serve.js';
import { fixedPlace, FREE_PORT } from '../../../src/infrastructure/mock/listen.js';
import { ListenHost } from '../../../src/infrastructure/mock/listen-host.js';
import { ServiceError } from '../../../src/infrastructure/service-error.js';
import { StubGenerationService } from '../../../src/infrastructure/services/stub-generation-service.js';
import { terminal } from '../../../src/infrastructure/terminal.js';
import { MockGeneratePrompts } from '../../../src/prompts/mock/generate.js';
import { MockServePrompts } from '../../../src/prompts/mock/serve.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { LIFETIME_FROM_STUB } from '../../../src/types/mock/routing/token-lifetime.js';
import { ProjectContext } from '../../../src/types/project-context.js';
import { occupied, portOf, released, send } from '../../helpers/mock-http.js';
import { TestRequest } from '../../helpers/mock-requests.js';
import { successStub } from '../../helpers/mock-stubs.js';

describe('MockServeAction', () => {
  let root: string;
  let prompts: sinon.SinonStubbedInstance<MockServePrompts>;
  let interrupt: () => void;
  let interrupted: sinon.SinonStub;

  const optionsWith = (overrides: Partial<MockServeOptions> = {}): MockServeOptions => ({
    project: ProjectContext.in(new DirectoryPath(root)),
    stubs: new DirectoryPath(root),
    canAsk: false,
    listen: FREE_PORT,
    tokenLifetime: LIFETIME_FROM_STUB,
    verbose: false,
    ...overrides
  });

  const serve = (overrides: Partial<MockServeOptions> = {}) =>
    new MockServeAction(new DirectoryPath(root), { commandName: 'mock:serve', shell: 'test' }, 'auth-key').execute(
      optionsWith(overrides)
    );

  /** The origin the action announced, once it has; the action runs until `interrupt` is called. */
  const served = (): Promise<string> =>
    new Promise((resolve) => {
      prompts.mockServed.callsFake((url) => resolve(url));
    });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'apimatic-mock-serve-'));
    fs.writeFileSync(path.join(root, 'a.json'), successStub());
    prompts = sinon.stub(MockServePrompts.prototype);
    interrupted = sinon.stub(terminal, 'interrupted').returns(
      new Promise((resolve) => {
        interrupt = resolve;
      })
    );
  });

  afterEach(() => {
    interrupt();
    sinon.restore();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('serves the stubs at the origin it announces until it is interrupted', async () => {
    const announced = served();
    const running = serve();

    const response = await send(await announced, TestRequest.get('/v1/x'));

    expect(response.status).to.equal(200);
    interrupt();
    await running;
  });

  it('announces the origin, the stubs directory and how many stubs it loaded', async () => {
    const announced = served();
    const running = serve();

    const url = await announced;

    expect(prompts.mockServed.firstCall.args).to.deep.equal([url, new DirectoryPath(root), 1]);
    expect(prompts.noStubsServed.called).to.be.false;
    interrupt();
    await running;
  });

  it('takes the stop signals over before it announces the origin, which a harness may act on at once', async () => {
    const announced = served();
    const running = serve();

    await announced;

    sinon.assert.callOrder(interrupted, prompts.mockServed);
    interrupt();
    await running;
  });

  it('releases the keyboard before it waits to be stopped, since a spinner leaves it swallowing CTRL+C', async () => {
    const releaseInput = sinon.stub(terminal, 'releaseInput');
    const announced = served();
    const running = serve();

    await announced;

    sinon.assert.callOrder(releaseInput, interrupted);
    interrupt();
    await running;
  });

  it('stops listening and ends as stopped once it is interrupted', async () => {
    const announced = served();
    const running = serve();
    const url = await announced;
    interrupt();

    const result = await running;

    const refused = await send(url, TestRequest.get('/v1/x')).then(
      () => false,
      () => true
    );
    expect([result.isCancelled(), result.getExitCode(), prompts.stopping.calledOnce, refused]).to.deep.equal([
      true,
      130,
      true,
      true
    ]);
  });

  it('reports every request on stderr when asked to be verbose', async () => {
    const announced = served();
    const running = serve({ verbose: true });
    const url = await announced;

    await send(url, TestRequest.get('/v1/x').query('q', '1'));

    const [logged] = prompts.requestServed.firstCall.args;
    expect([logged.line, logged.status, logged.outcome.kind]).to.deep.equal(['GET /v1/x?q=1', 418, 'miss']);
    interrupt();
    await running;
  });

  it('reports no request unless asked to', async () => {
    const announced = served();
    const running = serve();

    await send(await announced, TestRequest.get('/v1/x'));

    expect(prompts.requestServed.called).to.equal(false);
    interrupt();
    await running;
  });

  it('lists the problems of the stubs and fails without serving', async () => {
    fs.writeFileSync(path.join(root, 'b.json'), 'nope');

    const result = await serve();

    const [failure, directory] = prompts.stubProblems.firstCall.args;
    expect([
      result.isFailed(),
      result.getExitCode(),
      failure.kind === 'stubFiles' && failure.problems.map((problem) => problem.file),
      directory,
      prompts.mockServed.called
    ]).to.deep.equal([true, 1, ['b.json'], new DirectoryPath(root), false]);
  });

  it('says why it could not listen on a busy port and fails, trying no other', async () => {
    const holder = await occupied('127.0.0.1');
    const where = fixedPlace(ListenHost.localhost, portOf(holder));

    const result = await serve({ listen: where }).finally(() => released(holder));

    const [refusedAt, refusal] = prompts.notListening.firstCall.args;
    expect([result.isFailed(), refusedAt, refusal.kind, prompts.mockServed.called]).to.deep.equal([
      true,
      where,
      'portAnswered',
      false
    ]);
  });

  describe('a stubs directory that is missing or empty', () => {
    let projectDirectory: string;
    let stubsDirectory: string;
    let generatePrompts: sinon.SinonStubbedInstance<MockGeneratePrompts>;
    let generateStubs: sinon.SinonStub;

    const inProject = (...parts: string[]) => path.join(projectDirectory, ...parts);

    const write = (file: string, content = '') => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    };

    const serveProject = () =>
      serve({
        project: ProjectContext.in(new DirectoryPath(projectDirectory)),
        stubs: new DirectoryPath(stubsDirectory)
      });

    beforeEach(() => {
      projectDirectory = path.join(root, 'payments');
      stubsDirectory = inProject('stubs');
      write(inProject('src', 'spec', 'openapi.json'), '{ "openapi": "3.1.0" }');
      generatePrompts = sinon.stub(MockGeneratePrompts.prototype);
      generatePrompts.generateStubs.callsFake((run) => run);
      const download = new AdmZip();
      download.addFile('01-getX.json', Buffer.from(successStub()));
      generateStubs = sinon
        .stub(StubGenerationService.prototype, 'generateStubs')
        .callsFake(async () => ok(Readable.from([download.toBuffer()])));
    });

    for (const [what, arrange] of [
      ['is not there', () => undefined],
      ['is empty', () => fs.mkdirSync(stubsDirectory)],
      ['holds only its repository', () => fs.mkdirSync(path.join(stubsDirectory, '.git'), { recursive: true })],
      ['holds only a hidden file', () => write(path.join(stubsDirectory, '.gitkeep'))]
    ] as const) {
      it(`is filled from the API specification of the project and served, when it ${what}`, async () => {
        arrange();
        const announced = served();
        const running = serveProject();

        const response = await send(await announced, TestRequest.get('/v1/x'));

        expect([response.status, fs.existsSync(path.join(stubsDirectory, '01-getX.json'))]).to.deep.equal([200, true]);
        interrupt();
        await running;
      });
    }

    it('says so before it generates, naming the stubs directory and the source', async () => {
      const announced = served();
      const running = serveProject();

      await announced;

      sinon.assert.callOrder(prompts.stubsMissing, generateStubs, prompts.mockServed);
      expect([prompts.stubsMissing.firstCall.args, prompts.specificationMissing.called]).to.deep.equal([
        [new DirectoryPath(stubsDirectory), new DirectoryPath(inProject('src'))],
        false
      ]);
      interrupt();
      await running;
    });

    it('generates with the login and under the name of mock serve, asking nothing', async () => {
      const announced = served();
      const running = serveProject();

      await announced;

      const [, configDir, commandMetadata, authKey] = generateStubs.firstCall.args;
      expect([
        configDir,
        commandMetadata,
        authKey,
        generatePrompts.overwriteStubs.called,
        generatePrompts.cannotAskToOverwrite.called
      ]).to.deep.equal([
        new DirectoryPath(root),
        { commandName: 'mock:serve', shell: 'test' },
        'auth-key',
        false,
        false
      ]);
      interrupt();
      await running;
    });

    it('does not name the command that serves the stubs, which is the one running', async () => {
      const announced = served();
      const running = serveProject();

      await announced;

      expect([generatePrompts.stubsGenerated.calledOnce, generatePrompts.serveCommand.called]).to.deep.equal([
        true,
        false
      ]);
      interrupt();
      await running;
    });

    it('fails without serving when the stubs could not be generated, saying why', async () => {
      const refused = ServiceError.badRequest('The specification has no paths.');
      generateStubs.resolves(err(refused));

      const result = await serveProject();

      expect([
        result.isFailed(),
        result.getExitCode(),
        generatePrompts.stubsNotGenerated.firstCall.args,
        prompts.stubProblems.called,
        prompts.mockServed.called
      ]).to.deep.equal([true, 1, [refused], false, false]);
    });

    it('is left alone when stub files are there already', async () => {
      write(path.join(stubsDirectory, 'a.json'), successStub());
      const announced = served();
      const running = serveProject();

      await announced;

      expect([prompts.stubsMissing.called, prompts.specificationMissing.called, generateStubs.called]).to.deep.equal([
        false,
        false,
        false
      ]);
      interrupt();
      await running;
    });

    it('is not filled when it holds a file that is no stub file: it is served as no stubs, with a warning', async () => {
      write(path.join(stubsDirectory, 'README.md'), '# stubs');
      const announced = served();
      const running = serveProject();

      await announced;

      expect([
        prompts.stubsMissing.called,
        prompts.specificationMissing.called,
        generateStubs.called,
        prompts.noStubsServed.calledOnce,
        prompts.mockServed.firstCall.args[2],
        fs.readdirSync(stubsDirectory)
      ]).to.deep.equal([false, false, false, true, 0, ['README.md']]);
      interrupt();
      await running;
    });

    describe('where there is no API specification to generate from', () => {
      // An SDK repository: a `src` of its own, and the stubs directory its test harness names.
      beforeEach(() => {
        fs.rmSync(inProject('src'), { recursive: true });
        write(inProject('src', 'index.ts'), 'export {};');
      });

      it('fails as it did when the directory is not there, uploading nothing', async () => {
        const result = await serveProject();

        const [failure] = prompts.stubProblems.firstCall.args;
        expect([result.isFailed(), failure, prompts.stubsMissing.called, generateStubs.called]).to.deep.equal([
          true,
          { kind: 'directory', problem: { kind: 'missing' } },
          false,
          false
        ]);
      });

      it('serves no stub as it did when the directory is empty, uploading nothing', async () => {
        fs.mkdirSync(stubsDirectory);
        const announced = served();
        const running = serveProject();

        await announced;

        expect([prompts.mockServed.firstCall.args[2], prompts.stubsMissing.called, generateStubs.called]).to.deep.equal(
          [0, false, false]
        );
        interrupt();
        await running;
      });

      it('warns that it serves no stub before it announces the origin, which a harness may act on at once', async () => {
        fs.mkdirSync(stubsDirectory);
        const announced = served();
        const running = serveProject();

        await announced;

        sinon.assert.callOrder(prompts.noStubsServed, prompts.mockServed);
        expect(prompts.noStubsServed.firstCall.args).to.deep.equal([new DirectoryPath(stubsDirectory)]);
        interrupt();
        await running;
      });

      for (const [where, arrange] of [
        ['src holds no spec directory', () => undefined],
        ['src/spec is empty', () => fs.mkdirSync(inProject('src', 'spec'))],
        ['there is no src at all', () => fs.rmSync(inProject('src'), { recursive: true })]
      ] as const) {
        it(`says that it found no API specification before it fails on a directory that is not there, when ${where}`, async () => {
          arrange();

          const result = await serveProject();

          sinon.assert.callOrder(prompts.specificationMissing, prompts.stubProblems);
          expect([result.isFailed(), prompts.specificationMissing.args]).to.deep.equal([
            true,
            [[new DirectoryPath(stubsDirectory), new DirectoryPath(inProject('src'))]]
          ]);
        });
      }

      it('says that it found no API specification before it warns that it serves no stub from an empty directory', async () => {
        fs.mkdirSync(stubsDirectory);
        const announced = served();
        const running = serveProject();

        await announced;

        sinon.assert.callOrder(prompts.specificationMissing, prompts.noStubsServed, prompts.mockServed);
        expect(prompts.specificationMissing.args).to.deep.equal([
          [new DirectoryPath(stubsDirectory), new DirectoryPath(inProject('src'))]
        ]);
        interrupt();
        await running;
      });

      it('says nothing of a specification when the stub files are there, as an SDK repository has them', async () => {
        write(path.join(stubsDirectory, 'a.json'), successStub());
        const announced = served();
        const running = serveProject();

        await announced;

        expect([prompts.specificationMissing.called, prompts.mockServed.firstCall.args[2]]).to.deep.equal([false, 1]);
        interrupt();
        await running;
      });
    });
  });
});
