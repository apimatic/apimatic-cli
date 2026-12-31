# APIMatic CLI — Project Instructions

This file provides guidance when working with code in this repository.

## Project Overview

APIMatic CLI (`@apimatic/cli`) — the official CLI for APIMatic, built on oclif v5 with TypeScript ESM. It provides commands for API spec validation/transformation, SDK generation, and documentation portal management.

## Common Commands

```bash
# Build
pnpm build             # tsc (TypeScript 7) → outputs to lib/

# Lint
pnpm lint              # ESLint on src/**/*.{js,ts}
pnpm lint:fix          # ESLint with --fix --quiet

# Format
pnpm format            # Prettier write on src/**/*.{js,ts}

# README
pnpm readme            # after pnpm build; needs colour on (FORCE_COLOR=1 without a TTY, NO_COLOR unset) and COLUMNS unset

# Test (all)
pnpm test              # tsx + mocha, runs test/**/*.test.ts

# Test (single file)
pnpm exec tsx node_modules/mocha/bin/_mocha "test/actions/portal/serve.test.ts" --timeout 99999

# Run CLI locally
pnpm build:watch       # tsc --watch: recompiles src/ → lib/ on change; keep running in a separate terminal
pnpm apimatic <command>
pnpm apimatic <command> -i <abs-path-to-dir-containing-src>   # -i: for commands operating on a project directory containing src/
```

## Adding / upgrading dependencies

`pnpm-workspace.yaml` sets `minimumReleaseAge: 10080` (7 days) as a supply-chain defense. Brand-new package versions are blocked from install until they've been on the registry for at least a week. `@apimatic/*` is exempt via `minimumReleaseAgeExclude`.

If you hit `ERR_PNPM_PACKAGE_RECENTLY_PUBLISHED` adding a fresh release, either wait it out or run a one-off install with `pnpm install --config.minimumReleaseAge=0` (pnpm 11 has no `--ignore-minimum-release-age` flag; CI uses `--frozen-lockfile`, which bypasses the check entirely, so this only blocks manual `pnpm add` / `pnpm update`).

`@oclif/core` and its two plugins are pinned exactly, so that an `npm install -g` gets the versions of those three the tests ran: neither the lockfile nor a pnpm override reaches npm users, who under a `^` range get the newest oclif that matches. What the three depend on still floats for npm users. The `oclif` dev tool is pinned with them. Upgrade the four together, because each plugin and the tool name the `@oclif/core` range they need; a unit test fails while one of the four is a range or `@oclif/core` sits outside what another asks for. Set the version in `package.json` alone: the `@oclif/core` override in `pnpm-workspace.yaml` follows it, which keeps one copy installed. The `semver` override there replaces any `semver` range the four declare, so raise it to the highest of them, or the tests run oclif on a semver below the one it asks for.

`@fumadocs/json-schema`, the playground's example sampler, is pinned exactly so that a released CLI can't pick up a newer one, and the portal build gives it `fumadocs-openapi`'s copy of `@scalar/json-magic` (`portal-template/shared-json-magic.ts`, apimatic-io#2332). When you upgrade `fumadocs-openapi`, move the pin into its new range; a unit test fails while the pin sits outside it. Its json-magic, 0.24, declares Node 22.19, above the CLI's 22.14 floor. The floor stays at 22.14: `npm install -g` prints an EBADENGINE warning there and installs all the same, and a portal builds on 22.14.0. Check that again before you take a newer json-magic, with the packed CLI installed by npm, because the pnpm overrides hold this repo at 0.16. After upgrading Fumadocs or json-magic, run the portal tests workflow on the branch: it installs the packed CLI with npm, as customers do, and its Artifacts job fails unless a portal's page scripts hold exactly one copy of json-magic. The plugin can go once both `fumadocs-openapi` and the sampler depend on a json-magic that marks its proxies with `Symbol.for('isMagicProxy')`, because every copy then recognises every proxy, however many copies npm installs.

`portal-template/src/server.tsx` replaces TanStack Start's default server entry so that a prerendered page holds its whole content. `@tanstack/react-router` 1.170.41's `renderRouterToStream` starts the router's stream transform before it waits for React's `allReady`, so every Suspense boundary reaches the page as a placeholder that a script fills in later. When you upgrade `@tanstack/react-router`, compare the entry with that version's `ssr/renderRouterToStream` and carry over what changed. The entry can go once TanStack waits for `allReady` first again: without the entry, the portal build's e2e test "prerenders every page whole" then passes.

The CLI refuses some names in `content/`, and a `%` in the path of an image or wrong in its address, because the build or the preview fails on them (`unbuildableNames` in `src/types/portal/content-tree.ts`, `percentImages` in `page.ts`). One that fails only the preview is refused by `portal serve`, and `portal generate` warns of it. Vite 8.2.4 and Rolldown cut an import at `#` or `?`, and read `\` as `/`. Vite's dev server writes a `%` in an import as it is and then answers the browser 400, which leaves every page of the preview blank. TanStack Start (`@tanstack/start-plugin-core` 1.171.49, which `@tanstack/react-start` 1.168.60 brings) decodes each page's path twice, which throws on `%`, and its router, `@tanstack/router-core` 1.171.34, redirects a path with `^` to itself and reads `$id` as a parameter. The `^` fails only from Node 24 on, which encodes it in an address; on Node 22 the page builds and previews, and the CLI warns of it. `fumadocs-core` 16.20.6 takes what follows a `#` in an `<include>` for a section, and decodes the address of every Markdown image. After upgrading one of them, run the portal build's e2e tests: "what the CLI refuses in content/" builds a name of each kind past the check. A case that fails there because the portal builds is one the CLI can accept again; a case that fails on the error's text needs only its expected text changed. A `%` can be accepted once the preview's e2e test "serves each file of content/ as a page imports it" serves it as well.

## TypeScript toolchain — two compilers, on purpose

`tsc` is **TypeScript 7** (the native compiler) and is what `build`, `build:watch` and
`pretest` run. The bare `typescript` dependency is **TypeScript 6**, aliased to
`@typescript/typescript6`, and exists only so `@typescript-eslint` can load: every published
version of it declares `typescript >=4.8.4 <6.1.0` and throws at module init on TypeScript 7,
which would take out `lint`, `posttest` and the pre-commit hook. TypeScript 6 is also
available directly as `tsc6` if you need to compare the two.

This is Microsoft's documented side-by-side arrangement, and it is temporary. **Delete it
once typescript-eslint supports TypeScript 7** (tracked at
<https://github.com/typescript-eslint/typescript-eslint/issues/10940>): drop the
`@typescript/native` alias, point `typescript` back at `^7`, and bump `@typescript-eslint/*`
to whatever release added support. The one other dependent is
`test/e2e/portal-build.test.ts`, which resolves the compiler through
`@typescript/native/package.json`; point it back at `typescript` in the same change.

Two traps while it is in place:

- `pnpm outdated` lists both entries under the real name `typescript` and recommends bumping
  the linter's copy to 7.x. Don't: `posttest` will fail with a module-init throw that reads
  like a broken install. `pnpm update --latest` is safe, because `@typescript/typescript6`
  has never published above 6.x.
- TypeScript 6 dropped the automatic sweep of `node_modules/@types`, so any type-only global
  a project relies on must be named in that project's `types` array. `test/tsconfig.json`
  does this; the source project needs no list because it reaches its types through `node:`
  imports.

## Architecture — 5-Layer Stack

```
Command → Action → Application → Prompts / Infrastructure → Types
```

1. **Commands** (`src/commands/`) — oclif `Command` subclasses. Parse flags, build `CommandMetadata`, call `intro()` → `action.execute()` → `outro(result)`. No business logic.
2. **Actions** (`src/actions/`) — One per command. Orchestrate use-case: validate inputs via Context objects, coordinate services, return `ActionResult<T>`. Never throw to Command.
3. **Application** (`src/application/`) — Complex reusable domain algorithms. Pure transformations: data in → data out. No prompts, no API calls. (No such algorithms exist today; the directory reappears when one does.)
4. **Prompts** (`src/prompts/`) — All terminal UI via `@clack/prompts`. One class per command mirroring `actions/`. Uses `withSpinner` for async operations. No business logic.
5. **Infrastructure** (`src/infrastructure/`) — I/O adapters: `FileService`, `ZipService`, `NetworkService`, API services in `services/`. All return `Result<T, ServiceError>` (neverthrow).

Supporting: **Types** (`src/types/`) for value objects, context objects, and domain events, **client-utils** for auth credential management, **utils** for pure string helpers, **config** for shared Axios instance, **hooks** (`src/hooks/`) for oclif lifecycle hooks (the self-hosted engine check on `prerun`, and command-not-found suggestions), **env-info** (`src/infrastructure/env-info.ts`) singleton for CLI version, user-agent string, and base URL resolution. The launcher, `bin/run.js`, checks the Node version against `engines.node` before it loads oclif, which may not load on an older Node.

## Critical Code Conventions

- **ESM imports with `.js` extension** — even for `.ts` source files: `import { Foo } from "../../types/file/directoryPath.js"`
- **No raw string paths** — use `DirectoryPath`, `FilePath`, `FileName`, `UrlPath` value objects from `src/types/file/`
- **No `console.log`** — all output through `@clack/prompts` via Prompts classes only
- **Error handling**: Services return `Result<T, ServiceError>` (neverthrow); Actions return `ActionResult<T>` (success/failed/cancelled). No uncaught throws above infrastructure.
- **Prompts delegation** — Actions never call `log.*` directly; every message goes through `this.prompts.*`
- **Temp directories** — always use `withDirPath()` wrapper, never `tmp-promise` directly
- **`authKey` typed as `string | null = null`**, not `undefined`
- **Exit via `outro(result)`** — sets `process.exitCode`; never call `process.exit()` directly
- **`ActionResult` variants** — `success()`, `failed()`, `cancelled()`, `stopped()` (for long-running server commands), `actionRequired()` (the developer has something left to do, such as conflicts to resolve; yellow outro); exit codes 0 / 1 / 130 / 130 / 1 respectively
- **Constructor pattern**: `private readonly` properties, `public readonly execute = async (...) => { ... }`
- **`static cmdTxt`** on every Command using `format.cmd(...)` for example rendering
- **Commands use `export default class`** — oclif requires default export; actions, prompts, and services use named exports (`export class`)
- **Static fields use `readonly`** — `static readonly summary`, `static readonly description`, `static readonly cmdTxt` on every Command
- **Topic separator is space** — `apimatic portal generate`, not `apimatic portal:generate`
- **Comments are a design smell** — improve the design until they are unnecessary; if one is unavoidable, keep it to one line explaining *why*. Never restate the code, narrate a change, or address a future agent; nearby comment density is never a reason to add more.
- **Reuse infra** — network, file I/O, OS calls, sleep, time: use existing services, Node.js standard libraries and built-in JS APIs.
- **Readability is king** — simple names, simple domain models, composed with simple functions that turn one type into another instead of passing primitives around.
- **Validate once, up front** — no repeated runtime type checks; later code works with guaranteed types.
- **Async `Result`s are `Promise<Result<T, E>>`** — an `async` body that `await`s each step and returns early on `isErr()`. No `ResultAsync`, `safeTry`, `okAsync` or `errAsync` in new code: a signature never names `ResultAsync`, and a throwing promise becomes a `Result` through `try`/`catch` around the `await`.
- **No private instance methods** — a class has `private readonly` fields and public methods; a helper is a `private static` method or a module-level function.
- **No middlemen** — a method does something with each argument (reads it, transforms it, or combines it with the object's own state); no method only forwards to another call, and no layer re-exposes a service one to one.
- **Functional core, imperative shell** — a step reads every fact it needs first, decides as a pure function over that data, then does its I/O. `execute` is the script of the run and the only place that speaks; prompts word the data they are handed and decide nothing; a value with several outcomes (`ShareHook`, `SnapshotFetch`, `ActionResult`) offers `match` over named handlers, so a caller that leaves one out fails to compile; contexts answer data and never print.
- **Good code is not more functions** — a step's logic stays together where it reads as one thing; a function is split out only when it is used twice, when it separates a decision from I/O, or when its name says something the reader would otherwise work out. Even then, a function or method whose boilerplate (its doc comment, signature and closing brace) has more characters than its body is an unnecessary abstraction, such as a wrapper around a one-line call: inline it.
- **One prompts class per action** — wording is repeated per class rather than shared through a prompt module.
- **Flag descriptions match the docs** — a flag's `description` (which the generated README carries) and its row in apimatic-docs' CLI Reference (`v4/src/content/apimatic-cli/cli-reference.mdx`) say the same words; change both, or flag the mismatch.
- **Telemetry** — After `outro(result)`, commands optionally track failures via `result.match({ success: () => {}, failed: async () => { await new TelemetryService(configDir).trackEvent(new SomeFailedEvent(...), shell) }, cancelled: () => {}, actionRequired: () => {} })`. Event classes extend `DomainEvent` (`src/types/events/`). Only the `failed` handler is populated; the others are no-ops.

## Branching

Always start work from `dev`, the default branch. This applies to branches and worktrees alike.

- Make sure `dev` is current (`git fetch origin dev`) and branch from `origin/dev`.
- Open pull requests against `dev`.
- Never commit to `main`, and never branch from or target it unless the task is a hotfix you were asked for. If a task appears to require it otherwise, stop and ask.

**Worktrees** — a new worktree may not start at the `origin/dev` tip, so move it there before making any changes: `git fetch origin dev && git reset --hard origin/dev` (fresh, clean worktrees only). Confirm with `git log --oneline -1` that HEAD matches the `origin/dev` tip.

## Releases

A merge into `main`, `beta` or `1.x` is the release: semantic-release picks the version from commit headers, publishes to npm and GitHub Releases, and commits nothing back. Never bump `version` or write a changelog by hand, and never name an npm dist-tag in code. For a promotion, hotfix or back-merge, follow section 8 of `.ai/plans/release-pipeline.md`; a 1.x fix follows its 7.6.

## Commit Conventions

Uses [Conventional Commits](https://www.conventionalcommits.org/) enforced by commitlint + husky. Pre-commit runs lint-staged (ESLint + Prettier).

A PR into `dev` is squash-merged, and its title alone becomes the commit header that decides the release and its line in the notes. Write it for users as a Conventional Commit header, title a revert `revert(scope): …`, and mark a breaking change with `!` (`feat(sdk)!: …`) in a title or any commit; a `BREAKING CHANGE:` footer alone is ignored by the release, and the checks refuse one under a header without `!`.

**Do not commit or push automatically.** Always wait for explicit instruction from the user before running `git commit` or `git push`.

## Testing

- **Framework**: mocha + chai (expect style) + sinon + nock
- **Test location**: mirrors source — `test/commands/`, `test/actions/`, `test/types/`, `test/infrastructure/`
- **HTTP mocking**: nock for API calls
- **Run via tsx** (not ts-node) for ESM compatibility
- **Filesystem**: real directories under `os.tmpdir()`, made with `fs.mkdtempSync` and removed in
  `afterEach`. Do not reach for `mock-fs`: Node 26.8 rewrote `fs.readFile` to open, read and close
  in one thread-pool job, so the binding interception mock-fs relies on never fires. It throws at
  import, and patching past that only makes reads fall through to the real disk unnoticed
  (<https://github.com/tschaub/mock-fs/issues/447>).

## Skills

Reference these files for scaffolding new code:

- `.ai/skills/command.md` — Command + Action + Prompts conventions; scaffolding templates and checklists
- `.ai/skills/action.md` — Action class conventions; standard / minimal / delegation variants
- `.ai/skills/context.md` — Context object conventions; output / input / temp / pure variants
- `.ai/skills/prompt.md` — Prompts class conventions; simple / standard / delegation / wizard variants
- `.ai/skills/service.md` — Infrastructure Service conventions; SDK controller / axios-auth / axios-stateless variants
- `.ai/skills/value-object.md` — Value object (rich class) conventions; encapsulation, boundary unwrapping, composition rules
