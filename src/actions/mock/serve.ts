import { Listen } from '../../infrastructure/mock/listen.js';
import { MockHost } from '../../infrastructure/mock/mock-host.js';
import { terminal } from '../../infrastructure/terminal.js';
import { MockServePrompts } from '../../prompts/mock/serve.js';
import { CommandMetadata } from '../../types/common/command-metadata.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { TokenLifetime } from '../../types/mock/routing/token-lifetime.js';
import { ProjectContext } from '../../types/project-context.js';
import { StubsContext } from '../../types/stubs-context.js';
import { ActionResult } from '../action-result.js';
import { MockGenerateAction } from './generate.js';

export const DEFAULT_MOCK_PORT = 4010;

export interface MockServeOptions {
  readonly project: ProjectContext;
  readonly stubs: DirectoryPath;
  readonly canAsk: boolean;
  readonly listen: Listen;
  readonly tokenLifetime: TokenLifetime;
  readonly verbose: boolean;
}

export class MockServeAction {
  private readonly prompts: MockServePrompts = new MockServePrompts();
  private readonly configDir: DirectoryPath;
  private readonly commandMetadata: CommandMetadata;
  private readonly authKey: string | null;

  constructor(configDir: DirectoryPath, commandMetadata: CommandMetadata, authKey: string | null = null) {
    this.configDir = configDir;
    this.commandMetadata = commandMetadata;
    this.authKey = authKey;
  }

  public readonly execute = async (options: MockServeOptions): Promise<ActionResult> => {
    const { project, stubs, canAsk, listen, tokenLifetime, verbose } = options;

    // Only where an API specification is: an SDK repository has a `src` of its own, which is no source of stubs.
    if (!(await new StubsContext(stubs).exists()) && (await project.specsExist())) {
      this.prompts.stubsMissing(stubs, project.sourceDirectory());
      const generate = new MockGenerateAction(this.configDir, this.commandMetadata, this.authKey);
      // An empty directory has nothing to ask about, and the mock serves the stubs without being told to.
      const generated = await generate.execute({
        project,
        stubsDirectory: stubs,
        force: false,
        canAsk,
        suggestServe: false
      });
      if (!generated.isSuccess()) {
        return generated;
      }
    }

    const onRequest = verbose ? this.prompts.requestServed : undefined;
    const started = await MockHost.start({ stubs, listen, tokenLifetime, onRequest });

    switch (started.kind) {
      case 'stubProblems':
        this.prompts.stubProblems(started.problems, stubs);
        return ActionResult.failed();
      case 'notListening':
        this.prompts.notListening(started.where, started.reason);
        return ActionResult.failed();
      case 'running': {
        const { host } = started;
        clearStandardInput();
        // Before the origin is printed: a harness may stop the mock the moment it reads that line.
        const interrupted = this.prompts.blockExecution();
        if (host.stubs.all.length === 0) {
          this.prompts.noStubsServed(stubs);
        }
        this.prompts.mockServed(host.url, stubs, host.stubs.all.length);
        await interrupted;
        this.prompts.stopping();
        await host.stop();
        return ActionResult.stopped();
      }
    }
  };
}

// Clack leaves stdin in raw mode, which swallows CTRL+C until it is released.
function clearStandardInput() {
  if (process.platform !== 'darwin' && terminal.isInteractive()) {
    process.stdin.setRawMode(false);
    process.stdin.pause();
  }
}
