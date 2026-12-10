import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { expect } from 'chai';
import semver from 'semver';
import { build, optimizeDeps, resolveConfig, type Rolldown } from 'vite';
import { sharedJsonMagic } from '../../portal-template/shared-json-magic';

const CLI_COPY = "the CLI's own 0.13.4";
const OPENAPI_COPY = "fumadocs-openapi's 0.19.1";

const SAMPLER = `import { copy as proxy } from '@scalar/json-magic/magic-proxy';
import { copy as bundle } from '@scalar/json-magic/bundle';
export const sampler = { proxy, bundle };`;
const FUMADOCS_OPENAPI = `import { copy as proxy } from '@scalar/json-magic/magic-proxy';
export { sampler } from '@fumadocs/json-schema';
export const openapi = { proxy };`;
const API_DOCS = `import { copy as proxy } from '@scalar/json-magic/magic-proxy';
export const apiDocs = { proxy };`;
const PLAIN = `import { copy as proxy } from '@scalar/json-magic/magic-proxy';
export const plain = { proxy };`;
const ENTRY = `export { sampler, openapi } from 'fumadocs-openapi';
export { apiDocs } from '@fumadocs/api-docs';
export { plain } from './plain.js';`;

type Copies = Record<string, Record<string, string>>;

function writePackage(directory: string, name: string, entries: Record<string, string>): void {
  const files = Object.fromEntries(
    Object.keys(entries).map((entry) => [entry, `./${entry === '.' ? 'index' : entry.slice(2)}.js`])
  );
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name, type: 'module', exports: files }));
  for (const [entry, source] of Object.entries(entries)) fs.writeFileSync(path.join(directory, files[entry]), source);
}

/** A copy whose entry points both answer its name, so a bundle shows which copy each importer got. */
function jsonMagic(directory: string, copy: string): void {
  const source = `export const copy = ${JSON.stringify(copy)};`;
  writePackage(directory, '@scalar/json-magic', { './magic-proxy': source, './bundle': source });
}

function link(linkPath: string, target: string): void {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  // A junction is the only link type Windows grants without elevation.
  fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

/** The portal project, which reaches the CLI's packages through links, as the CLI's temp project does. */
function writeProject(root: string, installed: Record<string, string>): string {
  const project = path.join(root, 'project');
  for (const [name, directory] of Object.entries(installed)) {
    link(path.join(project, 'node_modules', ...name.split('/')), directory);
  }
  fs.writeFileSync(path.join(project, 'plain.js'), PLAIN);
  fs.writeFileSync(path.join(project, 'entry.js'), ENTRY);
  return project;
}

/** npm's tree: the CLI's pin at the top, and a nested copy each for fumadocs-openapi and the sampler. */
function npmInstall(root: string, samplerCopy: string): string {
  const modules = path.join(root, 'cli', 'node_modules');
  const at = (...segments: string[]) => path.join(modules, ...segments);
  jsonMagic(at('@scalar', 'json-magic'), CLI_COPY);
  writePackage(at('fumadocs-openapi'), 'fumadocs-openapi', { '.': FUMADOCS_OPENAPI });
  jsonMagic(at('fumadocs-openapi', 'node_modules', '@scalar', 'json-magic'), OPENAPI_COPY);
  writePackage(at('@fumadocs', 'json-schema'), '@fumadocs/json-schema', { '.': SAMPLER });
  jsonMagic(at('@fumadocs', 'json-schema', 'node_modules', '@scalar', 'json-magic'), samplerCopy);
  writePackage(at('@fumadocs', 'api-docs'), '@fumadocs/api-docs', { '.': API_DOCS });
  return writeProject(root, {
    'fumadocs-openapi': at('fumadocs-openapi'),
    '@fumadocs/api-docs': at('@fumadocs', 'api-docs'),
    '@scalar/json-magic': at('@scalar', 'json-magic')
  });
}

/** pnpm's store: each package in a directory of its own, its dependencies linked beside it. */
function pnpmInstall(root: string, sharedCopy: string): string {
  const store = path.join(root, 'cli', 'node_modules', '.pnpm');
  const stored = (key: string, name: string) => path.join(store, key, 'node_modules', ...name.split('/'));
  const cliJsonMagic = stored('@scalar+json-magic@0.13.4', '@scalar/json-magic');
  const oneJsonMagic = stored('@scalar+json-magic@0.16.1', '@scalar/json-magic');
  const sampler = stored('@fumadocs+json-schema@0.3.5', '@fumadocs/json-schema');
  const openapi = stored('fumadocs-openapi@12.6.5', 'fumadocs-openapi');
  const apiDocs = stored('@fumadocs+api-docs@0.2.8', '@fumadocs/api-docs');

  jsonMagic(cliJsonMagic, CLI_COPY);
  jsonMagic(oneJsonMagic, sharedCopy);
  writePackage(sampler, '@fumadocs/json-schema', { '.': SAMPLER });
  link(stored('@fumadocs+json-schema@0.3.5', '@scalar/json-magic'), oneJsonMagic);
  writePackage(openapi, 'fumadocs-openapi', { '.': FUMADOCS_OPENAPI });
  link(stored('fumadocs-openapi@12.6.5', '@scalar/json-magic'), oneJsonMagic);
  link(stored('fumadocs-openapi@12.6.5', '@fumadocs/json-schema'), sampler);
  writePackage(apiDocs, '@fumadocs/api-docs', { '.': API_DOCS });
  link(stored('@fumadocs+api-docs@0.2.8', '@scalar/json-magic'), cliJsonMagic);

  return writeProject(root, {
    'fumadocs-openapi': openapi,
    '@fumadocs/api-docs': apiDocs,
    '@scalar/json-magic': cliJsonMagic
  });
}

/** Which copy each importer got, read from an in-memory build of the project with the plugin. */
async function copiesBuilt(project: string): Promise<Copies> {
  const result = await build({
    root: project,
    configFile: false,
    logLevel: 'silent',
    plugins: [sharedJsonMagic(project)],
    build: {
      write: false,
      minify: false,
      lib: { entry: path.join(project, 'entry.js'), formats: ['es'], fileName: 'copies' }
    }
  });
  const [{ output }] = [result].flat() as Rolldown.RolldownOutput[];
  return { ...(await import(`data:text/javascript,${encodeURIComponent(output[0].code)}`)) };
}

/** Which copy each importer got, read from the packages as `portal serve` pre-bundles them, with the plugin. */
async function copiesPreBundled(project: string): Promise<Copies> {
  const config = await resolveConfig(
    {
      root: project,
      configFile: false,
      logLevel: 'silent',
      optimizeDeps: {
        include: ['fumadocs-openapi', '@fumadocs/api-docs'],
        noDiscovery: true,
        rolldownOptions: { plugins: [sharedJsonMagic(project)] }
      }
    },
    'serve'
  );
  const { optimized } = await optimizeDeps(config, true);
  const preBundled = (name: string) => import(pathToFileURL(optimized[name].file).href);
  return { ...(await preBundled('fumadocs-openapi')), ...(await preBundled('@fumadocs/api-docs')) };
}

// Calling `resolveId` alone would pass even if Vite's own resolver answered first, so each case runs Vite itself.
describe('sharedJsonMagic', () => {
  const installs = [
    {
      name: 'an npm install, where the sampler nests a different version',
      write: npmInstall,
      samplerCopy: "the sampler's 0.16.1",
      openapiCopy: OPENAPI_COPY
    },
    {
      name: 'an npm install, where the sampler nests a second copy of the same version',
      write: npmInstall,
      samplerCopy: "the sampler's 0.19.1",
      openapiCopy: OPENAPI_COPY
    },
    {
      name: 'a pnpm install, where the two share one copy',
      write: pnpmInstall,
      samplerCopy: 'the shared 0.16.1',
      openapiCopy: 'the shared 0.16.1'
    }
  ];

  const runs = [
    { name: 'a build', copiesOf: copiesBuilt, others: ['apiDocs', 'plain'] },
    // `portal serve` pre-bundles the packages with only the plugins `optimizeDeps` is given, never the build's.
    { name: "serve's pre-bundling", copiesOf: copiesPreBundled, others: ['apiDocs'] }
  ];

  for (const install of installs) {
    describe(`in ${install.name}`, () => {
      let root: string;
      let project: string;

      before(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-json-magic-'));
        project = install.write(root, install.samplerCopy);
      });

      after(() => fs.rmSync(root, { recursive: true, force: true }));

      for (const run of runs) {
        describe(`through ${run.name}`, () => {
          let copies: Copies;

          before(async () => {
            copies = await run.copiesOf(project);
          });

          it("gives the sampler's magic proxy fumadocs-openapi's copy, whose proxies its getRaw then unwraps", () => {
            expect(copies.sampler.proxy).to.equal(install.openapiCopy);
            expect(copies.openapi.proxy).to.equal(install.openapiCopy);
          });

          it("leaves the sampler's bundle imports on its own copy", () => {
            expect(copies.sampler.bundle).to.equal(install.samplerCopy);
          });

          it('leaves every other importer on the copy it gets anyway, @fumadocs/api-docs included', () => {
            for (const other of run.others) expect(copies[other].proxy, other).to.equal(CLI_COPY);
          });
        });
      }
    });
  }
});

describe("the example sampler's pin", () => {
  const dependencies = (...segments: string[]): Record<string, string> =>
    JSON.parse(fs.readFileSync(path.join(process.cwd(), ...segments, 'package.json'), 'utf8')).dependencies;

  // Outside fumadocs-openapi's range, npm would nest a floating sampler for it again, and the pin would hold nothing.
  it('holds the sampler at one version, inside the range fumadocs-openapi asks for', () => {
    const pin = dependencies()['@fumadocs/json-schema'];
    const asked = dependencies('node_modules', 'fumadocs-openapi')['@fumadocs/json-schema'];

    expect(semver.valid(pin), `${pin} is one version`).to.equal(pin);
    expect(semver.satisfies(pin, asked), `${pin} is within ${asked}`).to.be.true;
  });
});
