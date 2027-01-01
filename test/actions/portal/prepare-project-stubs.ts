import fs from 'fs';
import path from 'path';
import { ok } from 'neverthrow';
import sinon from 'sinon';
import { PortalProjectService } from '../../../src/infrastructure/portal-project-service';
import { PortalArtifactsService } from '../../../src/infrastructure/services/portal-artifacts-service';
import { PreparePortalProjectPrompts } from '../../../src/prompts/portal/prepare-project';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { FileName } from '../../../src/types/file/fileName';
import { FilePath } from '../../../src/types/file/filePath';
import { CodeSampleCatalogs } from '../../../src/types/portal/code-samples';
import { PortalArtifacts } from '../../../src/types/portal/portal-artifacts';
import { PORTAL_LANGUAGES } from '../../../src/types/sdk/generate';

export interface PreparePortalProjectStubs {
  prompts: sinon.SinonStubbedInstance<PreparePortalProjectPrompts>;
  artifacts: sinon.SinonStub;
  runtimeProblem: sinon.SinonStub;
  prepare: sinon.SinonStub;
}

/**
 * What a run delivers for a portal with every available language and a plugin, which backs the
 * pages of any fixture. The files are never read: the project service is stubbed wherever these are.
 */
export function completeArtifacts(
  languages: readonly string[] = PORTAL_LANGUAGES,
  { plugin = true, codeSampleCatalogs = new CodeSampleCatalogs([]), pluginHoldsMcpServers = false } = {}
): PortalArtifacts {
  const delivered = new DirectoryPath('artifacts');
  return new PortalArtifacts(
    codeSampleCatalogs,
    new Map(languages.map((language) => [language, new FilePath(delivered, new FileName(`${language}.zip`))])),
    new Map(languages.map((language) => [language, `## Installation\n\nInstall the ${language} SDK.\n`])),
    plugin ? new FilePath(delivered, new FileName('plugin.zip')) : undefined,
    pluginHoldsMcpServers
  );
}

/** A copy of `fixture` at `directory`, its `apimatic.json` changed by `edit`. */
export function fixtureWithConfig(
  fixture: DirectoryPath,
  directory: DirectoryPath,
  edit: (config: Record<string, any>) => void
): DirectoryPath {
  fs.cpSync(fixture.toString(), directory.toString(), { recursive: true });
  const configFile = path.join(directory.toString(), 'src', 'apimatic.json');
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  edit(config);
  fs.writeFileSync(configFile, JSON.stringify(config));
  return directory;
}

/**
 * What `PreparePortalProjectAction` reaches for, stubbed the same way for both commands that run
 * it. A test that cares about one of these overrides it afterwards; the defaults are the happy path.
 */
export function stubPreparePortalProject(): PreparePortalProjectStubs {
  const prompts = sinon.stub(PreparePortalProjectPrompts.prototype);
  // The spinner would render to stdout; pass the underlying promise straight through.
  prompts.generateArtifacts.callsFake((fn) => fn);

  return {
    prompts,
    artifacts: sinon.stub(PortalArtifactsService.prototype, 'generate').resolves(ok(completeArtifacts())),
    runtimeProblem: sinon.stub(PortalProjectService.prototype, 'runtimeProblem').returns(null),
    prepare: sinon.stub(PortalProjectService.prototype, 'prepare').callsFake(async (projectDirectory, source) =>
      ok({
        projectDirectory,
        viteBinary: new FilePath(projectDirectory, new FileName('vite.js')),
        contentSource: source.contentDirectory,
        staticSource: source.staticDirectory
      })
    )
  };
}
