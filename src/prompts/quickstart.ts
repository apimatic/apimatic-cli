import { Result } from 'neverthrow';
import { isCancel, log, multiselect, select, text } from '@clack/prompts';
import { UrlPath } from '../types/file/urlPath.js';
import { format as f, getTree } from './format.js';
import { DirectoryPath } from '../types/file/directoryPath.js';
import { FilePath } from '../types/file/filePath.js';
import { Directory } from '../types/file/directory.js';
import { createFileOrUrlFromInput } from '../types/file/resource-input.js';
import { PortalAuthorizationFailure } from '../infrastructure/services/portal-authorization-service.js';
import { APIMATIC_CONFIG_FILE_NAME, ConfigFinding, findingClause } from '../types/apimatic-config/document.js';
import { PluginConfigWriteFailure } from '../types/plugin-config-context.js';
import { PortalScaffoldProblem, PortalSourceProblem, SomePluginSettings } from '../types/portal/portal-source.js';
import { GENERATED, GITIGNORE, GitignoreFailure } from '../types/project-context.js';
import { METADATA_FILE_NAME } from '../types/project-layout.js';
import { DownloadProblem, FileReadProblem, ResourceKind } from '../types/resource-context.js';
import {
  AVAILABLE_LANGUAGES,
  Language,
  languageChoiceLabel,
  languageLabel,
  UPCOMING_LANGUAGES
} from '../types/sdk/generate.js';
import { noteWrapped, withSpinner } from './prompt.js';
import { reportAuthorizationFailure } from './portal/authorization.js';
import { convertToOpenApi3, reportSourceProblem, specPath } from './portal/source.js';
import { CONFIGURING_VALIDATION_URL } from './api/links.js';

const vscodeExtensionUrl =
  'https://marketplace.visualstudio.com/items?itemName=apimatic-developers.apimatic-for-vscode';

export class QuickstartPrompts {
  public welcomeMessage() {
    log.message(`This wizard will walk you through creating your API Documentation
Portal, SDKs and Context Plugins.
Let's get started!`);
  }

  public importSpecStep() {
    log.info(`Step 1 of 3: Import your OpenAPI Definition`);
  }

  /** The project came with its own source directory, so there is nothing to import into it. */
  public importSpecStepAdopted(sourceDirectory: DirectoryPath) {
    log.info(`Step 1 of 3: Using the OpenAPI Definition already in ${f.path(sourceDirectory)}`);
  }

  /** `defaultSpecUrl` is null once the sample has failed to download; it is not offered again. */
  public async specPathPrompt(defaultSpecUrl: UrlPath | null): Promise<FilePath | UrlPath | undefined> {
    const spec = await text({
      message: `Provide a local path or a public URL for your OpenAPI Definition file:`,
      placeholder: defaultSpecUrl
        ? 'Provide absolute URL/local path or press Enter to use a sample OpenAPI file from APIMatic.'
        : 'Provide an absolute URL or local path to your OpenAPI Definition file.',
      ...(defaultSpecUrl === null ? {} : { defaultValue: defaultSpecUrl.toString() }),

      validate: (value) => {
        if (!value && defaultSpecUrl === null) {
          return 'Please enter a file path or URL.';
        }
        if (value && !createFileOrUrlFromInput(value)) {
          return 'Please enter a valid file path or URL.';
        }
      }
    });
    if (isCancel(spec)) {
      return undefined;
    }
    return createFileOrUrlFromInput(spec);
  }

  // Named rather than shown by path: the file checked is the wizard's own copy in a temporary directory.
  public specFormatUnsupported(spec: FilePath, format: string) {
    const message = `${f.var(spec.name().toString())} is ${format}, not OpenAPI 3.x. ` + convertToOpenApi3();
    log.error(message);
  }

  /** For a document that names no format at all: a Postman collection, a RAML file, arbitrary JSON. */
  public specNotRecognised(spec: FilePath) {
    const message = `${f.var(spec.name().toString())} is not an OpenAPI 3.x document. ` + convertToOpenApi3();
    log.error(message);
  }

  public specsUnsupported(problem: PortalSourceProblem, sourceDirectory: DirectoryPath) {
    reportSourceProblem(problem, sourceDirectory);
  }

  public configMissing(sourceDirectory: DirectoryPath) {
    const configFile = f.var(APIMATIC_CONFIG_FILE_NAME);
    log.error(`${specPath(sourceDirectory)} already holds files, but ${f.path(sourceDirectory)} has no ${configFile}.`);
    log.message(
      `Add the project's ${configFile} there, or run ${f.cmdAlt('apimatic', 'quickstart')} from a directory ` +
        `with no ${f.var('src')} to start a new portal.`
    );
  }

  public configUnsupported(findings: readonly ConfigFinding[], sourceDirectory: DirectoryPath) {
    const configFile = f.var(APIMATIC_CONFIG_FILE_NAME);
    log.error(`The ${configFile} in ${f.path(sourceDirectory)} cannot be used: ${findingClause(findings)}.`);
  }

  public runtimeUnsupported(reason: string) {
    log.error(reason);
  }

  /** Names the address that failed: without it the same message repeats for every retry. */
  public specUnavailable(problem: DownloadProblem | FileReadProblem) {
    if (problem.kind === 'fileUnreadable') {
      log.error('The specified file does not exist or is not a valid file. Please enter a valid file path.');
      return;
    }
    log.error(`${problem.error.errorMessage} Could not download ${f.link(problem.url.toString())}.`);
  }

  public noSpecSpecified() {
    log.error('No API Definition was provided.');
  }

  public async useDefaultSpecPrompt(): Promise<boolean> {
    const useDefaultSpec = await select({
      message: `How would you like to proceed?`,
      options: [
        {
          value: 'no',
          label: `1. Fix the issues`
        },
        { value: 'yes', label: `2. Use an example API spec instead (recommended)` }
      ]
    });
    if (isCancel(useDefaultSpec)) {
      return false;
    }
    return useDefaultSpec === 'yes';
  }

  public fixYourSpec() {
    log.info(`Fix your API Definition, then run ${f.cmdAlt('apimatic', 'quickstart')} again.`);
  }

  public validateSpecStep() {
    log.info(`Step 2 of 3: Validate and Lint your OpenAPI Definition`);
  }

  public specValidationFailed(kind: ResourceKind) {
    log.error(`Oops, it looks like there are some errors in your API Definition`);
    const where = kind === 'project' ? 'beside your API definition' : 'zipped together with your API definition';
    const message = [
      ...this.validateWithAgent(kind),
      '',
      `Or use APIMatic's interactive VS Code Extension:`,
      f.link(vscodeExtensionUrl),
      '',
      `If a linting rule doesn't fit your API, turn it off or lower its severity in an ` +
        `${f.var(METADATA_FILE_NAME)} ${where}:`,
      f.link(CONFIGURING_VALIDATION_URL)
    ].join('\n');
    noteWrapped(message, 'How to fix');
  }

  // A placeholder rather than the user's own path or URL, which no quoting survives every shell with.
  private validateWithAgent(kind: ResourceKind): string[] {
    const validate = f.cmdAlt('apimatic', 'api', 'validate');
    if (kind === 'project') {
      return [`Ask an AI coding agent to run ${validate} and fix what it reports.`];
    }
    const specFlag = kind === 'url' ? f.flag('url', '<url>') : f.flag('file', '<path>');
    return [`Ask an AI coding agent to run this command and fix what it reports:`, `${validate} ${specFlag}`];
  }

  public createPortalStep() {
    log.info(`Step 3 of 3: Create your portal`);
  }

  public authorizationFailed(failure: PortalAuthorizationFailure) {
    reportAuthorizationFailure(failure);
  }

  public async projectDirectoryPrompt(): Promise<DirectoryPath | undefined> {
    const projectDirectory = await text({
      message:
        'Enter the directory path where you would like to setup the API Portal (must be empty, apart from hidden files such as .git):',
      placeholder: 'Provide absolute path to the directory or press Enter to use the current directory.',
      defaultValue: './'
    });

    if (isCancel(projectDirectory)) {
      return undefined;
    }

    return DirectoryPath.fromUserInput(projectDirectory);
  }

  public projectDirectoryDoesNotExist(projectDirectory: DirectoryPath) {
    log.error(`The specified directory path ${f.path(projectDirectory)} does not exist.`);
  }

  public projectDirectoryNotEmpty(projectDirectory: DirectoryPath) {
    const message =
      `The target directory ${f.path(projectDirectory)} is not empty. ` +
      `Please provide a path to an empty directory or clear its contents.`;
    log.error(message);
  }

  public noProjectDirectoryProvided() {
    log.error('No directory was specified.');
  }

  public scaffoldFailed(problem: PortalScaffoldProblem, sourceDirectory: DirectoryPath) {
    switch (problem.kind) {
      case 'configUnreadable': {
        const message =
          `${f.var(APIMATIC_CONFIG_FILE_NAME)} is already in ${f.path(sourceDirectory)} and could not be read, ` +
          `so the portal was not written into it.`;
        log.error(message);
        return;
      }
      case 'configUnwritable': {
        log.error(`${f.var(APIMATIC_CONFIG_FILE_NAME)} could not be written to ${f.path(sourceDirectory)}.`);
        return;
      }
      case 'sourceUnwritable': {
        log.error(`${f.path(sourceDirectory)} could not be written: ${problem.reason}`);
        return;
      }
    }
  }

  public downloadSpecFile<T, E>(fn: Promise<Result<T, E>>) {
    return withSpinner(
      'Downloading API Definition',
      `API Definition downloaded`,
      'Unable to download API Definition',
      fn
    );
  }

  public nextSteps(configFile: FilePath): void {
    const message = [
      `Change the name, logo and colours in the ${f.var('portal')} block of ${f.path(configFile)}; ` +
        `your editor completes and checks it.`,
      `Set ${f.var('portal.site.url')} to your hosting address for canonical links and a sitemap.`,
      `Add Markdown pages under ${f.var('src/content')}; the preview reloads as you edit them.`,
      `Run ${f.cmdAlt('apimatic', 'portal', 'generate')} to produce static files you can host.`
    ].join('\n');
    noteWrapped(message, 'Next Steps');
  }

  public printDirectoryStructure(projectDirectory: DirectoryPath, structure: Directory) {
    const heading = `${f.var('src')} directory containing source files created at ${f.path(projectDirectory)}\n`;
    const message = getTree(structure.toTreeNode());
    log.info(heading + message);
  }

  public pluginNeedsLanguages(settings: SomePluginSettings) {
    const file = f.var(APIMATIC_CONFIG_FILE_NAME);
    const plugin = f.var('plugin');
    const pluginUrl = f.var('portal.pluginUrl');
    const reasons: Record<SomePluginSettings, [why: string, removed: string]> = {
      plugin: [`${file} has a ${plugin} block, and a context plugin is built from SDK languages`, plugin],
      'portal.pluginUrl': [
        `${file} sets ${pluginUrl}, which links a context plugin for the project's SDK languages`,
        pluginUrl
      ],
      both: [
        `${file} has a ${plugin} block and sets ${pluginUrl}, and a context plugin needs the project's SDK languages`,
        'both'
      ]
    };
    const [why, removed] = reasons[settings];
    log.info(
      `${why}, so pick at least one. To build a portal without SDKs, remove ${removed} and run the quickstart again.`
    );
  }

  // Everything is checked: a first portal covering every language it can is the answer one Enter gives.
  public async selectLanguages(withoutSdksOffered: boolean): Promise<Language[] | undefined> {
    log.message(f.hint(`${UPCOMING_LANGUAGES.map(languageLabel).join(', ')} are coming soon`));

    const question = 'Which SDK languages should your portal include?';
    const selected = await multiselect<Language>({
      message: withoutSdksOffered ? `${question} Untick them all for a portal without SDKs.` : question,
      options: AVAILABLE_LANGUAGES.map((language) => ({ value: language, label: languageChoiceLabel(language) })),
      initialValues: [...AVAILABLE_LANGUAGES],
      required: !withoutSdksOffered
    });
    return isCancel(selected) ? undefined : selected;
  }

  // Names the project: `src` is written by then, and the quickstart run inside it resumes at the language question.
  public languageSelectionCancelled(projectDirectory: DirectoryPath) {
    log.info(
      `Quickstart cancelled. To choose the SDK languages and build the portal later, run ` +
        `${f.cmdAlt('apimatic', 'quickstart')} from inside ${f.path(projectDirectory)}.`
    );
  }

  public configNotWritten(failure: PluginConfigWriteFailure, sourceDirectory: DirectoryPath) {
    const problem = failure === 'unreadable' ? 'read' : 'written';
    const message =
      `${f.var(APIMATIC_CONFIG_FILE_NAME)} in ${f.path(sourceDirectory)} could not be ${problem}. ` +
      `Check that it can be ${problem} and try again.`;
    log.error(message);
  }

  /** A warning, not an error: the portal is already written, and Git tracking it does not stop a build. */
  public gitignoreNotUpdated(failure: GitignoreFailure, projectDirectory: DirectoryPath) {
    const problem = failure === 'unreadable' ? 'read' : 'written';
    const message =
      `${f.var(GITIGNORE)} in ${f.path(projectDirectory)} could not be ${problem}, so ` +
      `${GENERATED.map((entry) => f.var(entry)).join(', ')} were not added to it. ` +
      `Add them yourself, or Git will track everything the CLI generates.`;
    log.warn(message);
  }
}
