# Plan: one copy of json-magic for the playground (apimatic-io#2332)

Status: **done; the fix is apimatic-cli#511.** Step 6's blank-page issue is apimatic-io#2372; the upstream reports are tracked on apimatic-io#2332 *(P6)*.
- The first review, on 2026-12-07 (issuecomment-7473854390): its changes are marked *(S1)* to *(S3)*, and the updated plan was posted as issuecomment-7474748716.
- The second review, on 2026-12-08 (issuecomment-7513822685): its seven changes are marked *(R1)* to *(R7)*.
- The reply to the second review was posted on 2026-12-08 (issuecomment-7514771361), and the branch `fix/portal-playground-data-clone-error` was moved to `dev` at `f706a68b` (2.4.0).
- Step 2, the fix, was done on 2026-12-09: its tests were written first and seen to fail, and a do-nothing plugin and one without `enforce: 'pre'` fail them too.
- Step 3, the CI check, was done on 2026-12-09. Its shell was run by hand on an npm install of each CLI: the released 2.4.0 counts 2 marks and fails, and the packed branch counts 1 and passes. That run lacked GitHub's `-eo pipefail`, so a count of 0 failing without its message came to light only in the PR's review *(P1)*.
- Step 4, the verification, was done on 2026-12-09: every check passed on the npm-installed branch, and the released 2.4.0 still crashes on the same pages (section 6, Results).
- Step 5 was done on 2026-12-09: the branch was pushed, the portal tests passed on it, and apimatic-cli#511 was opened.
- The PR's review, on 2026-12-09: its six changes are marked *(P1)* to *(P6)*, and all six were made on 2026-12-10.
- The fix was tried as a spike on an npm install of the released 2.3.1, where it worked for both `portal generate` and `portal serve`.
- The first version (2026-12-03) was summarised in issuecomment-7371252556.

## 1. Goal and scope

**The problem:** on a built or served portal, an API page crashes with `DataCloneError` (`structuredClone` in the playground) when its request carries an object or list value that Fumadocs' example sampler reads. QA found 90 such pages across 12 customer specs.

**The goal:**
- **Now:** those pages render, the playground opens with the example filled in, and Send works. The fix must hold for an npm install of the CLI, which is how customers get it, and not only for the pnpm install our tests use.
- **Later:** a check in our own CI fails if a future dependency change brings the crash back.

**In scope (the CLI PR):**
- the fix: a resolve plugin in the portal template;
- the sampler pin, so a released CLI can't change after its release *(S3)*;
- their tests;
- the CI check;
- two notes for whoever next upgrades these dependencies.

**Separate from the CLI PR, each drafted for the user first:**
- the issue's "Related finding" (a blank page for a request body with no media type) as its own issue. The second review agrees it deserves one;
- two upstream reports (the user chose to file them on 2026-12-07):
  - to Fumadocs, building on fuma-nama/fumadocs#3882: pin the sampler exactly again, or share json-magic between the two packages;
  - to Scalar: mark proxies with `Symbol.for`.

**Out of scope:** moving the CLI's own `@scalar/json-magic` off 0.13.4 (D1).

**Affected versions:** 2.0.0–2.4.0 *(R1)*. 2.4.0 and 2.4.0-beta.1 ship the same pins as 2.3.1 (checked in their `package.json`), and a portal built with the released 2.4.0 has two copies of the mark in its playground chunk.

## 2. What's wrong

**The mechanism:**
- `fumadocs-openapi` reads the spec through `@scalar/json-magic`'s magic proxy (`createMagicProxy`).
- To build the example request, its sampler, `sample()` in `@fumadocs/json-schema`, picks a schema's `const`, `examples`, `enum` or `default`, and unwraps it with its own copy's `getRaw`. A media type's `example` goes through `fumadocs-openapi`'s `getRaw` instead, so it isn't affected.
- On page load the playground copies its form values with `structuredClone` (`mapValues` in `fumadocs-openapi/dist/playground/auth.js`), and a proxy can't be cloned.
- `getRaw` recognises a proxy by `Symbol('isMagicProxy')`, which is private to the copy of json-magic that made it.

**The verdict is both** (2026-12-07):
- Fumadocs lets the sampler float: `fumadocs-openapi` 12.6.5 asks for `@fumadocs/json-schema` `^0.3.5`, where 12.1.1 pinned it exactly.
- Scalar marks proxies with a `Symbol` private to each copy.
- Our pin of `@scalar/json-magic` at exactly 0.13.4 (for `portal-template/src/lib/openapi-bundle.server.ts`) adds a second copy even where Fumadocs' ranges line up.

| CLI release | fumadocs-openapi (its json-magic) | the sampler npm picks (its json-magic) | what npm installs |
|---|---|---|---|
| 2.0.0, 2.1.0, 2.2.0 | 12.1.1 (`^0.13.5`) | 0.2.0 (`^0.13.5`) | 0.13.4 at the top, two nested 0.13.5 copies |
| 2.3.0, 2.3.1, installed before 2026-12-04 | 12.6.5 (`^0.19.0`) | 0.3.6 or 0.3.7 (`^0.19.0`) | 0.13.4 at the top, two nested 0.19.1 copies |
| 2.3.0, 2.3.1 installed since 2026-12-04, and every 2.4.0 | 12.6.5 (`^0.19.0`) | 0.3.8, 0.3.9 since 2026-12-07, or 0.3.10 since 2026-12-08 (`^0.24.1`) | 0.13.4 at the top, nested 0.19.1 and 0.24.x |

Sampler releases: 0.3.5 on 2026-10-23, 0.3.6 on 11-21, 0.3.7 on 12-03, 0.3.8 on 12-04, 0.3.9 on 12-07, 0.3.10 on 12-08. CLI releases: 2.3.0 on 11-24, 2.3.1 on 12-01, 2.4.0-beta.1 and 2.4.0 on 12-07.

- **npm:** it keeps our pin at the top, so `fumadocs-openapi` and the sampler each get their own nested copy, and the sampler's `getRaw` doesn't recognise `fumadocs-openapi`'s proxies.
- **pnpm** (`dev`, CI, our tests): the override `fumadocs-openapi>@scalar/json-magic: ^0.16.1` and the locked sampler 0.3.5 (`^0.16.1`) give **one** 0.16.1 copy. That's why our tests never saw the crash.
- **Upgrading Fumadocs alone doesn't fix it:** with `fumadocs-openapi` 12.6.12, the CLI's dependencies still get two copies (0.24.2 twice), because our 0.13.4 stays at the top.
- **Upstream met it too:** fuma-nama/fumadocs#3882 is this crash in plain Fumadocs. Its merged "fix" (#3883) is only a changeset: it released sampler 0.3.6 with the same json-magic range as `fumadocs-openapi`, which held until 0.3.8 moved to json-magic 0.24 on 2026-12-04.

**Evidence (2026-12-03 and 2026-12-08).** A local repro, kept outside the repo, has 12 cases, c06–c09 being controls. Every row is an npm install unless it says otherwise.

| Build | c01–c05, c10–c12 | c06–c09 | copies of the mark in the client bundle |
|---|---|---|---|
| 2.0.0 | crash | ok | 2 |
| 2.3.1, under `generate` and `serve` | crash | ok | 2 |
| 2.4.0 (a portal built on 2026-12-08) | not scanned | not scanned | 2 |
| 2.3.1, sampler's copy junctioned to fumadocs-openapi's | ok | ok | 1 |
| 2.3.1 + this plan's plugin (spike), under `generate` and `serve` | ok | ok | 1 |
| 2.3.1 + the plugin, but not wired into `optimizeDeps` | ok under `generate`, **crash under `serve`** | ok | – |
| `dev` from the repo (pnpm) | ok | ok | 1 |

**Checked in Node (2026-12-07):** a 0.19.1 proxy unwrapped by `getRaw` from a second 0.19.1 copy, or from 0.24.2, throws `DataCloneError`; the same copy clones it. Sampler 0.3.5 on `fumadocs-openapi`'s 0.19.1 proxies, with the redirect, samples the 11 value cases the same as with one shared copy.

## 3. Decisions

- **D1. Fix it where the portal is built, not in the CLI's json-magic version.**
  - The plugin works whatever npm installs, for every version pair.
  - Moving the CLI's direct `@scalar/json-magic` to 0.19 would:
    - move our spec bundler from 0.13, so the split-spec fix of #354 would need checking again;
    - bring in json-magic 0.19's undici 8, which needs Node 22.19, above our 22.14 floor, so CI's `--engine-strict` install fails;
    - have to be redone at every Fumadocs upgrade.
- **D2. Redirect only the sampler's `@scalar/json-magic/magic-proxy` import** *(S2)*. The sampler's `bundle` and `bundle/plugins/node` imports stay as they are. `@fumadocs/api-docs` also imports `magic-proxy` (for json-magic `^0.13.3`), and our bundler uses 0.13's `bundle`; neither is touched.
- **D3. Use a plugin, not a `resolve.alias`.** It's the only form verified under both `generate` and `serve`, and it changes only the sampler's import. An alias would also catch `@fumadocs/api-docs`'s sampler, with no test covering it. The first review suggested the alias as optional; the second agrees with the plugin.
- **D4. Wire the plugin into both places Vite resolves packages:**
  - `plugins`, for `portal generate` and the server build;
  - `optimizeDeps.rolldownOptions.plugins`, for `portal serve`'s pre-bundling, which doesn't run Vite's plugins. The spike proved both are needed.
- **D5. Resolve through `fumadocs-openapi`'s own location, with `enforce: 'pre'`** *(R3)*. The plugin resolves the import as if `fumadocs-openapi`'s `package.json` had made it. It hard-codes no path or version, so npm, a global npm install, `npx`, pnpm and `pnpm dlx` all work. Vite 8 runs its own resolver before any plugin without `enforce: 'pre'`.
- **D6. Pin `@fumadocs/json-schema` at exactly 0.3.5, as a direct dependency** *(S3)*.
  - It's the version our lockfile and tests already run.
  - 0.3.6 and 0.3.7 (json-magic 0.19) and 0.3.8 onward (0.24) all need undici 8, so Node 22.19.
  - npm keeps 0.3.5 at the top with the CLI's dependencies. Since `fumadocs-openapi` is pinned too, the two json-magic copies can only move by patch versions.
  - The plugin is still needed: npm still nests 0.19.1 for `fumadocs-openapi` and 0.16.1 for the sampler.
  - **What the pin costs** *(R4)*: a fresh npm install of 2.4.0 gets sampler 0.3.10 today (2026-12-09). The pin leaves these out (from the sampler's changelog), and QA should not read them as regressions:
    - 0.3.7: a `oneOf`/`anyOf` variant in the Schema UI takes its parent's `required` list; type labels get a `data-type` attribute;
    - 0.3.8: numbers sampled inside narrow `exclusiveMinimum`/`exclusiveMaximum` ranges; map samples respect `maxProperties`; a primitive `$ref` in `allOf` is sampled as its type; titled `type` arrays print as their types;
    - 0.3.9: `const` values printed in type names;
    - 0.3.10: `matches()` no longer accepts a value that a schema shared by several union members rejects.
    - 0.3.6's "Fix playground crash on free-form JSON request bodies" is the #3883 changeset (same code as 0.3.5), so nothing is lost there.
  - It's still the right call: the CLI never tested those versions, and they need a newer Node.
- **D7. Guard the outcome, not the mechanism.** The CI check counts the mark's copies in the page scripts of a portal built by the **npm-installed** CLI. It doesn't matter why a second copy appears.
- **D8. "One copy" means the browser bundle** *(R5)*. The server bundle loads `fumadocs-openapi` from `node_modules`, where the plugin can't reach, so on an npm install the prerender still pairs two copies. It can't crash, because the clone runs only in a `useEffect` and on Send.
- **D9. No customer names or specs in the PR, its tests or its fixtures** *(R7)*. The customer pages are checked locally only.
- **D10. No user-facing docs or CHANGELOG.** semantic-release writes the release note from the PR title.

## 4. Changes

1. **New file `portal-template/shared-json-magic.ts`**, beside `dependency-directories.ts`:

   ```ts
   // `getRaw` knows only the proxies its own copy of json-magic made. Under npm the sampler gets a
   // copy of its own, and the playground then clones a proxy (apimatic-io#2332).
   export function sharedJsonMagic(portalProjectDirectory: string): Plugin {
     const fumadocsOpenapi = fs.realpathSync.native(
       path.join(portalProjectDirectory, 'node_modules', 'fumadocs-openapi', 'package.json')
     );
     return {
       name: 'apimatic:shared-json-magic',
       enforce: 'pre',
       resolveId(source, importer, options) {
         if (source !== MAGIC_PROXY || importer === undefined || !isWithinJsonSchema(importer)) return null;
         return this.resolve(source, fumadocsOpenapi, { ...options, skipSelf: true });
       }
     };
   }
   ```

   - `MAGIC_PROXY` is `'@scalar/json-magic/magic-proxy'` *(S2)*.
   - Its name starts `apimatic:`, like the template's other plugins *(P3)*.
   - `isWithinJsonSchema` matches a path with a `node_modules/@fumadocs/json-schema/` segment, after Vite's `normalizePath`, as `static-images.ts` does *(P4)*. On Windows the pre-bundling hands the plugin backslashed paths.
   - The real code follows the repo's conventions: named helpers, comments only where they say why.
2. **`portal-template/vite.config.ts`:** add `sharedJsonMagic(portalProjectDirectory)` first in `plugins`, and in `optimizeDeps.rolldownOptions.plugins`. Each gets a one-line comment on why.
3. **`package.json`:** `@fumadocs/json-schema` at exactly `0.3.5` in `dependencies` (D6). Update `pnpm-lock.yaml`.
4. **`.github/workflows/portal_tests.yml`, the `artifacts` job:**
   - its sparse checkout adds `test/resources/portal-inputs/without-sdks` next to `.github` *(R6)*;
   - after the suite's step (`if: ${{ !cancelled() && steps.setup.outcome == 'success' }}`, so it runs after a failed suite too, but not without a CLI), a step **"artifacts — one copy of json-magic in the page scripts"**:
     - runs `apimatic portal generate` on the fixture with the CLI that `build-cli` installed with npm and the setup restored;
     - counts the mark over every emitted `.js` file (the playground's code sits in a split chunk), matching any quote with any one character: `Symbol\(.isMagicProxy.\)` *(R2)*;
     - fails with a `::error::` naming the count and this issue unless the total is exactly 1. A count of 0 also fails: it means json-magic renamed its mark.
     - GitHub runs the step with `bash -eo pipefail`, where a grep that finds nothing would stop it before the message, so the count ignores grep's status *(P1)*.
   - The count depends on what gets bundled, not on the spec, so no new fixture is needed. Without SDKs the build needs no SDK generation (checked on `dev`: one mark, in that chunk).
5. **`pnpm-workspace.yaml`:** one sentence in the json-magic override's comment: the portal build gives the sampler `fumadocs-openapi`'s copy (`portal-template/shared-json-magic.ts`), so the override isn't what keeps the playground working.
6. **`.ai/instructions.md`, under "Adding / upgrading dependencies":** a short paragraph:
   - the sampler pin moves with `fumadocs-openapi`;
   - a sampler on json-magic 0.19 or later needs a decision on the Node floor;
   - after upgrading Fumadocs or json-magic, run the portal tests workflow on the branch; its json-magic step checks the npm install.
7. **Nothing in `src/`.** The template folder is copied whole. Confirm that `portal-template/tsconfig.json` and the template checks in `test/portal-template.test.ts` include the new top-level file.

## 5. Tests (written first, watched to fail)

1. **The plugin, on fake installs, through a real Vite build and serve's pre-bundling** *(S1, S2, R3, P2)*. New `test/portal-template/shared-json-magic.test.ts`:
   - **Three installs** under `os.tmpdir()`, built with junctions through the helper `dependency-directories.test.ts` also uses, `test/helpers/directory-link.ts` *(P5)*:
     - npm-style with two **different** versions (0.19 for `fumadocs-openapi`, 0.16 for the sampler);
     - npm-style with two copies of one version;
     - pnpm-style with one copy.

     Each copy's `magic-proxy` and `bundle` entries export a marker string of their own, and `@fumadocs/api-docs` imports a 0.13 copy.
   - **The check:** an in-memory Vite `build()` (`write: false`) of an entry that imports the sampler, `fumadocs-openapi`, `@fumadocs/api-docs` and a plain module, with the plugin. Then assert from the output that:
     - the sampler's `magic-proxy` lands on `fumadocs-openapi`'s copy;
     - its `bundle` imports, `@fumadocs/api-docs` and every other importer are left alone.
   - **And through serve's pre-bundling** *(P2)*: Vite's `optimizeDeps()` pre-bundles `fumadocs-openapi` and `@fumadocs/api-docs` with the plugin in `rolldownOptions.plugins`, and the same assertions hold. Without the plugin there, the two npm cases fail.
   - **Before the fix:** it fails today because the module doesn't exist. It must also fail with a plugin that does nothing; check that once by hand.
   - If a build is slow, share one build per install across the assertions. Calling `resolveId` directly is not enough: it passes even when the plugin never runs in a build *(R3)*.
2. **The pin** *(S3)*: the pinned sampler satisfies the installed `fumadocs-openapi`'s range. Otherwise an upgrade (12.6.12 asks for `^0.3.9`) would make npm nest a floating sampler again, and the pin would stop working without anyone noticing.
3. **The config:** next to the existing `optimizeDeps` check in `test/portal-template.test.ts`, assert that `vite.config.ts` registers `sharedJsonMagic(` in `plugins` and in `optimizeDeps.rolldownOptions.plugins`. Test 1 runs the plugin in both places; this checks that the template puts it there.
4. **The CI check (change 4):** run its shell commands locally before committing:
   - against the released 2.4.0's build of the fixture: count 2, so it fails;
   - against the fixed build: count 1, so it passes.
5. **Existing suites stay green:** unit (`pnpm test`) and e2e (`APIMATIC_E2E=1`, the portal build and serve suites). Under pnpm the plugin should change nothing.

## 6. Verification (as a customer installs it)

1. **The shipped tree** *(S1)*: `pnpm pack` on the branch, then `npm install` the tarball into a scratch folder.
   - `npm ls @scalar/json-magic` still shows two nested copies, and `npm ls @fumadocs/json-schema` shows 0.3.5. The fix has to work despite the two copies.
   - The 12 cases under `generate` and `serve` (a scripted scan that presses Send, with every outside request stubbed): all render, and Send works.
   - One mark in the browser bundle (D8).
   - The prerender log has no errors, and the HTML of the 12 case pages is complete *(R5)*.
2. **The plugin alone** *(S1)*: the same 12 cases on today's unpinned 2.4.0 tree (0.19.1 with 0.24.x), with only the plugin added.
3. **Customer pages** (approved by the user on 2026-12-03), locally only (D9): three of the customer portals attached to the issue (4 crashing pages of 18, 15 of 41 and 1 of 11).
   - Download the zips from the issue's comment into a local folder outside git.
   - Build each with the packed CLI and scan exactly the pages the issue lists, with every outside request stubbed.
   - Delete the folder after the PR merges.
4. **Compare with the released 2.4.0:** the same pages still crash, which shows the checks would catch the bug.
5. **Regression gate:** `gh workflow run portal_tests.yml -R apimatic/apimatic-cli --ref fix/portal-playground-data-clone-error -f tests_ref=main`, on the user's go. It must fail nothing that dev's latest run passes, and the new json-magic step must pass.

### Results (2026-12-09, steps 1–4)

Each released or packed CLI was installed as CI installs it, `npm install -g --prefix <folder>`, on Windows with Node 24.14; the reference build ran from the repo. To keep Vite's log of a build that succeeds, which the CLI shows only for one that fails, each of those installs got one line in its compiled build service that writes the log to a file; it changes nothing that gets bundled. The scan opens every page, opens the playground and presses Send, with every outside request stubbed. The page scripts' marks were counted as the CI step counts them.

| Build | npm tree (json-magic) | repro c01–c05, c10–c12 | controls c06–c09 | customer pages | marks |
|---|---|---|---|---|---|
| this branch, packed, under `generate` | 0.13.4 at the top; `fumadocs-openapi` 0.19.1; sampler 0.3.5 with 0.16.1 | ok | ok | 20 of 20 ok | 1 |
| the same install, under `serve` | the same | ok | ok | – | 1 in the pre-bundled dependencies |
| released 2.4.0 + the plugin alone (step 2) | `fumadocs-openapi` 0.19.1; sampler 0.3.10 with 0.24.3 | ok | ok | – | 1 |
| released 2.4.0, as installed today (step 4) | the same | `DataCloneError` | ok | 20 of 20 `DataCloneError` | 2 |
| `dev` from the repo (pnpm), for reference | one 0.16.1 | ok | ok | – | 1 |

- **Prerender** *(R5)*: the branch's build log has no errors, prerenders the same 37 routes as the released 2.4.0 (the 17 pages the CLI reports, 16 Markdown copies, the app shell, `llms.txt`, `llms-full.txt` and `search.json`), and has the same seven warning lines, of three kinds (config imports without a file extension, CSS optimisation, chunk size). The prerendered text of the 12 case pages is identical to the build from the repo, where every package shares one copy.
- **Customer pages** (D9): three portals, 1, 4 and 15 listed pages, built and scanned under `generate` only. They were built without their `languages` block, because the playground doesn't depend on it, and every listed page still crashes on 2.4.0, so the inputs reproduce the bug. One portal's documents declare no `servers`, so its Send goes to the page's own address; that request is the only one that fails, and it fails with a 404 from the local file server.
- **Step 3's check** ran against the same installs: 2.4.0 counts 2 and fails, the branch counts 1 and passes.

## 7. Steps

Each step: test first, then the change, then checks (Prettier `--end-of-line auto`, `pnpm pretest`, eslint, unit). Commit only on the user's "commit", and push only on their go.

1. **The reply and the branch.**
   - [x] Post the reply to the second review (2026-12-08, issuecomment-7514771361).
   - [x] Move the branch to `dev` at `f706a68b` (it had no commits).
   - [x] Commit this plan: `docs(plans): add the plan for the playground's DataCloneError` (2026-12-08). The comment drafts stay untracked.
2. **The fix.** Section 5's tests 1–3 fail first, then changes 1–3 and 5–7 make them pass. The unit and e2e suites stay green. Commit `fix(portal): give the playground's example sampler fumadocs-openapi's copy of json-magic`.
3. **The CI check.** Change 4, with section 5's test 4 run by hand. Commit `ci(portal): check that the npm-installed CLI builds a portal with one copy of json-magic`.
4. **Verification.** Section 6, steps 1–4. Record the results here and tick the steps: commit `docs(plans): record the npm-install check of the json-magic fix`.
5. **Push, regression run, PR.**
   - Push the branch (`-u origin`).
   - Run the regression (section 6, step 5).
   - Open the PR against `dev`; its description is drafted for the user first and linted with `.github/commitlint-pull-request.cjs`.
6. **Separately:** draft the blank-page issue and the two upstream reports for the user, then file them and link them on #2332.

## 8. The PR

- **Title (squash, so the release line):** `fix(portal): keep API pages with object or list examples from crashing`.
- **Body:**
  - the cause in three sentences, with section 2's version table;
  - why the fix is in the build (D1), the pin (D6) and the CI check (D7);
  - what the pin leaves out, so QA doesn't read it as a regression *(R4)*;
  - how it was checked under npm, without customer names *(R7)*;
  - portals built with 2.0.0–2.4.0 keep the crash until they're generated again with the fixed CLI *(R1)*;
  - the blank pages are a different cause, filed as their own issue.

  Refer to the issue as `Refs apimatic/apimatic-io#2332`, so it stays open for QA to verify after the release.
- **Merging:** never merge it ourselves.

## 9. Risks

- **Fumadocs splits the versions apart.** If a future sampler asks for a json-magic that `fumadocs-openapi` doesn't, the redirect hands it `fumadocs-openapi`'s version. The pin test (section 5, test 2) and the CI check flag an upgrade that changes the pair.
- **A new package starts importing `magic-proxy`** in the page scripts. The plugin wouldn't cover it, but the CI check would fail (D7).
- **The prerender pairs two copies** on an npm install (D8). It can't crash today; if Fumadocs ever clones during the prerender, the verification's prerender log would show it.
- **A layout we haven't tried, such as Yarn PnP.** The plugin does nothing unless the importer is inside `@fumadocs/json-schema`, and it resolves through Vite's own resolver. At worst a portal behaves as it does today.
- **Dev-server cache.** Covered: `portal generate` and `portal serve` build in a new temp project on every run, so no pre-bundle cache outlives one. Vite 8 also keys that cache on the names of the config's plugins, so even a project an older CLI already served would be pre-bundled again.
