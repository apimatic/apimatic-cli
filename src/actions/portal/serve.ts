import { Result } from 'neverthrow';
import { PortalServePrompts } from '../../prompts/portal/serve.js';
import { APIMATIC_CONFIG_FILE_NAME } from '../../types/apimatic-config/document.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { FileName } from '../../types/file/fileName.js';
import { FilePath } from '../../types/file/filePath.js';
import { ActionResult } from '../action-result.js';
import { CommandMetadata } from '../../types/common/command-metadata.js';
import { ProjectContext } from '../../types/project-context.js';
import { isSkippedByGlob } from '../../types/portal/content-tree.js';
import { GeneratedPages } from '../../types/portal/generated-pages.js';
import { PortalArtifacts } from '../../types/portal/portal-artifacts.js';
import {
  PortalBuildOptions,
  PortalSettings,
  PortalSource,
  PortalSourceProblem,
  WatchedSource
} from '../../types/portal/portal-source.js';
import { PreviewConfig } from '../../types/portal/preview-config.js';
import { PreviewContent } from '../../types/portal/preview-content.js';
import { PreviewSpecs } from '../../types/portal/preview-specs.js';
import { WatchedHtmlFiles } from '../../types/portal/watched-html-files.js';
import { PortalConfig } from '../../types/portal/portal-config.js';
import { FileWatch, FileWatchService } from '../../infrastructure/file-watch-service.js';
import { NetworkService } from '../../infrastructure/network-service.js';
import { LauncherService } from '../../infrastructure/launcher-service.js';
import { terminal } from '../../infrastructure/terminal.js';
import { PortalDevServerService } from '../../infrastructure/portal-dev-server-service.js';
import { PortalProjectService } from '../../infrastructure/portal-project-service.js';
import { errorMessage } from '../../utils/error-utils.js';
import { PreparePortalProjectAction } from './prepare-project.js';

export const DEFAULT_PORTAL_PORT = 23513;

/** Begins a watch that runs `onChange` on each save, or answers why it could not begin. */
type WatchStarter = (onChange: () => Promise<void>, onFailed: (reason: string) => void) => Result<FileWatch, string>;

export class PortalServeAction {
  private readonly prompts: PortalServePrompts = new PortalServePrompts();
  private readonly networkService: NetworkService = new NetworkService();
  private readonly launcherService: LauncherService = new LauncherService();
  private readonly projectService = new PortalProjectService();
  private readonly devServerService = new PortalDevServerService();
  private readonly fileWatchService = new FileWatchService();
  private readonly configDir: DirectoryPath;
  private readonly commandMetadata: CommandMetadata;
  private readonly authKey: string | null;

  public constructor(configDir: DirectoryPath, commandMetadata: CommandMetadata, authKey: string | null = null) {
    this.configDir = configDir;
    this.commandMetadata = commandMetadata;
    this.authKey = authKey;
  }

  public readonly execute = async (
    project: ProjectContext,
    port: number,
    openInBrowser: boolean,
    build: PortalBuildOptions,
    onServing?: () => void
  ): Promise<ActionResult> => {
    const prepare = new PreparePortalProjectAction(this.configDir, this.commandMetadata, this.authKey);
    return await prepare.execute(project, build, {
      onPrepared: async (portalProject, source, artifacts) => {
        const servePort = await this.networkService.getServerPort([port, 3000, 3001, 3002]);
        if (servePort !== port) {
          this.prompts.usingFallbackPort(port, servePort);
        }

        const server = await this.prompts.startPreview(this.devServerService.start(portalProject, servePort));

        if (server.isErr()) {
          this.prompts.startFailed(server.error.log);
          return ActionResult.failed();
        }

        this.prompts.portalServed(server.value.url, project.sourceDirectory());
        if (openInBrowser) {
          await this.launcherService.openUrlInBrowser(server.value.url);
        }
        if (onServing) {
          onServing();
        }

        // The content's tab names are checked against the generated sections, which apimatic.json
        // adds and removes, and which the root nav.json makes tabs of or places in Home.
        let generatedPages = source.generatedPages;
        const contentWatch = this.watchContent(project, source, () => generatedPages, portalProject.projectDirectory);
        const configWatches = this.watchConfig(
          project,
          source,
          artifacts,
          portalProject.projectDirectory,
          build,
          (settings) => {
            const sectionsChanged = !settings.generatedPages.makesSameSectionsAs(generatedPages);
            generatedPages = settings.generatedPages;
            if (sectionsChanged) {
              contentWatch?.recheck();
            }
          }
        );
        const specWatch = this.watchSpecs(project, source);
        const closeWatches = async () => {
          await specWatch?.close();
          await configWatches.close();
          await contentWatch?.close();
        };

        this.clearStandardInput();

        try {
          // Raced with the exit too: waiting only on the signal left a crashed server advertised as running.
          const interrupted = this.prompts.blockExecution().then(() => ({ kind: 'interrupted' as const }));
          const stopped = server.value.exited.then((output) => ({ kind: 'exited' as const, output }));
          const outcome = await Promise.race([interrupted, stopped]);
          // First, so a save still being handled is not reported after the preview says it stops.
          await closeWatches();

          if (outcome.kind === 'exited') {
            this.prompts.previewStopped(outcome.output);
            return ActionResult.failed();
          }

          this.prompts.stopping();
          await server.value.stop();
          return ActionResult.stopped();
        } finally {
          // Before the portal project goes: a save being handled writes into it.
          await closeWatches();
        }
      }
    });
  };

  /**
   * Held to the rules a build applies: an edit a build would refuse is reported as `portal
   * generate` would report it, and the preview keeps what it last accepted.
   */
  private watchConfig(
    project: ProjectContext,
    source: PortalSource,
    artifacts: PortalArtifacts,
    portalProjectDirectory: DirectoryPath,
    build: PortalBuildOptions,
    onApplied: (settings: PortalSettings) => void
  ): Pick<FileWatch, 'close'> {
    const sourceDirectory = project.sourceDirectory();
    const sourceContext = project.portalSource();
    const preview = new PreviewConfig(source, source.staticDirectory !== null);
    const refuse = (problem: PortalSourceProblem) => {
      if (preview.refuse(problem)) {
        this.prompts.configRejected(problem, sourceDirectory);
      }
    };

    // In turn: `apimatic.json` and each file it names has a watch of its own, and a Save All saves them together.
    const applyEdit = inTurn(async (saved: WatchedSource) => {
      const parsed = await sourceContext.resolveConfig(source.suggestedSite);
      if (parsed.isErr()) {
        refuse(parsed.error);
        return;
      }
      // Before its files are read: one a build refuses is fixed by a save of its own, which has to be heard.
      htmlWatches.follow(htmlFilesOf(parsed.value.config, sourceDirectory));
      const reloaded = await sourceContext.resolveSettings(parsed.value, build);
      if (reloaded.isErr()) {
        refuse(reloaded.error);
        return;
      }
      const settings = reloaded.value;

      const missing = settings.generatedPages.missingFrom(artifacts);
      if (missing !== null) {
        if (preview.refuse(missing)) {
          this.prompts.editNeedsRestart(missing);
        }
        return;
      }

      if (preview.staticDirectoryNotServed(settings)) {
        this.prompts.staticDirectoryNotServed(sourceDirectory);
      }

      const applied = await this.projectService.applyConfig(portalProjectDirectory, settings);
      if (applied.isErr()) {
        this.prompts.notApplied(saved, applied.error, sourceDirectory);
        return;
      }
      this.prompts.configShown(preview.show(settings, applied.value), saved, sourceDirectory);
      onApplied(settings);
    });

    // With no run at its start: the save that names a file reads it after its watch begins.
    const htmlWatches = new WatchedHtmlFiles((file) =>
      openWatch(
        this.prompts,
        { kind: 'htmlFile', file },
        sourceDirectory,
        () => applyEdit({ kind: 'htmlFile', file }),
        (onChange, onFailed) => this.fileWatchService.watch(sourceDirectory, file, onChange, onFailed)
      )
    );
    htmlWatches.follow(htmlFilesOf(source.config, sourceDirectory));
    const configFile = new FilePath(sourceDirectory, new FileName(APIMATIC_CONFIG_FILE_NAME));
    const configWatch = openWatch(
      this.prompts,
      { kind: 'config' },
      sourceDirectory,
      () => applyEdit({ kind: 'config' }),
      (onChange, onFailed) => this.fileWatchService.watch(sourceDirectory, configFile, onChange, onFailed)
    );
    configWatch?.recheck();
    return {
      close: async () => {
        await configWatch?.close();
        await htmlWatches.close();
      }
    };
  }

  /** Held to a build's rules, as `apimatic.json` is: a refused save is reported, and the preview kept as it was. */
  private watchContent(
    project: ProjectContext,
    source: PortalSource,
    generatedPages: () => GeneratedPages,
    portalProjectDirectory: DirectoryPath
  ): FileWatch | undefined {
    const contentDirectory = source.contentDirectory;
    if (contentDirectory === null) {
      return undefined;
    }
    const sourceDirectory = project.sourceDirectory();
    const sourceContext = project.portalSource();
    const preview = new PreviewContent(source.contentNotices);

    const check = async () => {
      const checked = await sourceContext.resolveContent(source.specs, generatedPages());
      if (checked.isErr()) {
        preview.refuse();
        this.prompts.contentRejected(checked.error, sourceDirectory);
        return;
      }
      const applied = await this.projectService.applyContent(
        portalProjectDirectory,
        contentDirectory,
        checked.value.files
      );
      if (applied.isErr()) {
        this.prompts.notApplied({ kind: 'content' }, applied.error, sourceDirectory);
        return;
      }
      this.prompts.contentShown(preview.show(checked.value.notices), sourceDirectory);
    };

    // What the build never reads, as an editor's swap file, would only have the check run again.
    const watch = openWatch(this.prompts, { kind: 'content' }, sourceDirectory, check, (onChange, onFailed) =>
      this.fileWatchService.watchTree(contentDirectory, onChange, onFailed, isSkippedByGlob)
    );
    watch?.recheck();
    return watch;
  }

  /** Held to a build's rules, as `content/` is, but the preview itself leaves out a reference it cannot read. */
  private watchSpecs(project: ProjectContext, source: PortalSource): FileWatch | undefined {
    const sourceDirectory = project.sourceDirectory();
    const sourceContext = project.portalSource();
    const preview = new PreviewSpecs(source.specs);

    const check = async () => {
      const checked = await sourceContext.resolveSpecs();
      if (checked.isErr()) {
        preview.refuse();
        this.prompts.specRejected(checked.error, sourceDirectory);
        return;
      }
      this.prompts.specsShown(preview.show(checked.value), sourceDirectory);
    };

    // As for content: an editor's swap file, saved while a document is refused, would only repeat the refusal.
    const watch = openWatch(this.prompts, { kind: 'spec' }, sourceDirectory, check, (onChange, onFailed) =>
      this.fileWatchService.watchTree(source.specDirectory, onChange, onFailed, isSkippedByGlob)
    );
    watch?.recheck();
    return watch;
  }

  // Clack leaves stdin in raw mode, which swallows CTRL+C until it is released.
  private clearStandardInput() {
    if (process.platform !== 'darwin' && terminal.isInteractive()) {
      process.stdin.setRawMode(false);
      process.stdin.pause();
    }
  }
}

/** Runs `handle` on each save the watch reports, and says so when the watch cannot begin, or fails once running. */
function openWatch(
  prompts: PortalServePrompts,
  watched: WatchedSource,
  sourceDirectory: DirectoryPath,
  handle: () => Promise<void>,
  watch: WatchStarter
): FileWatch | undefined {
  // The watch drops whatever its handler throws, which would leave the preview stale without a word.
  const onChange = async () => {
    try {
      await handle();
    } catch (error) {
      prompts.notChecked(watched, errorMessage(error), sourceDirectory);
    }
  };
  const started = watch(onChange, (reason) => prompts.watchFailed(watched, reason, sourceDirectory));
  if (started.isErr()) {
    prompts.notWatched(watched, started.error, sourceDirectory);
    return undefined;
  }
  return started.value;
}

function htmlFilesOf(config: PortalConfig, sourceDirectory: DirectoryPath): FilePath[] {
  return config
    .brandSettings()
    .htmlFiles()
    .map(({ file }) => file.resolveIn(sourceDirectory));
}

/** Runs `handle` for one save at a time, and once for the saves reported while one waits its turn. */
function inTurn(handle: (saved: WatchedSource) => Promise<void>): (saved: WatchedSource) => Promise<void> {
  let last: Promise<void> = Promise.resolve();
  let waiting: Promise<void> | null = null;
  return (saved) => {
    waiting ??= last.then(() => {
      waiting = null;
      return handle(saved);
    });
    // The turn after it comes whether or not this one fails.
    last = waiting.catch(() => undefined);
    return waiting;
  };
}
