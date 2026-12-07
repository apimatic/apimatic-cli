**Repo:** [apimatic/apimatic-cli](https://github.com/apimatic/apimatic-cli). Line references are at `dev` [`bab883c9`](https://github.com/apimatic/apimatic-cli/commit/bab883c914839d2cac2e95c4c5933b33dd31d15b).
**Status:** implementation plan, updated 2026-12-03. Steps 1 to 6, 8 and 9 are built on `feat/portal-without-sdks`. Step 8 revises D5 and reverts step 4, and step 7's regression run passes again after it. Step 9 answers the PR review, with no change in behaviour. Every decision and open question is settled: D1 to D11 in review on 2026-11-27 (D1 with a change: an empty `languages` block stays an error), then D12, D13 and Q3 to Q6 in the answers of 2026-11-30. Section 9 says where each review point landed, section 10 does the same for each answer, and sections 11 and 12 for the later reviews.

This builds on the requirement write-up *"Changes for an HTTP-only portal"*, written against `dc266c72` on `sohail/subpath-external-own-files`. That branch merged into `dev` as apimatic/apimatic-cli#486 (`bab883c9`), and every file this plan touches is identical at the two commits, so the write-up's line numbers hold on `dev`.

## 1. Goal and scope

An HTTP-only portal is one whose `apimatic.json` has no `languages` block. It has the API reference with its cURL tab and playground, the user's own pages, and nothing else: no SDKs tab, no SDK samples, no downloads.

```jsonc
// Accepted today: cURL + SDK tabs
{ "portal": { "site": { "name": "Acme API" } }, "languages": { "typescript": {} } }

// HTTP-only: refused today with "'languages' must name at least one SDK language…"
{ "portal": { "site": { "name": "Acme API" } } }

// Refused today and after this change: an empty block names nothing (D1)
{ "portal": { "site": { "name": "Acme API" } }, "languages": {} }
```

The cURL tab needs nothing from the server. [`usage-tabs.tsx:34`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/portal-template/src/components/usage-tabs.tsx#L33-L40) puts it first and appends SDK samples after it, so with no samples it stands alone. No `http` key is added to the config.

"HTTP-only" is this plan's own term. The CLI and the template use it nowhere, and it can be read as "not HTTPS", so every message a user sees says "a portal without SDKs" instead.

**In scope:** apimatic-cli only, `portal-pages/` included.
**Out of scope:** codegen-v2 (never called for an HTTP-only portal, per D3) and `portal-template/` (no change; the e2e build in step 3 confirms it). apimatic/v4-test-automation, the QA team's browser suite: it covers a feature after its release, so this work adds no tests to it, and its part here is a regression run (section 4, amended 2026-12-02).

## 2. Decisions

### Confirmed in review, 2026-11-27

D1 to D4 came from the requirement write-up as recommendations; they are confirmed here, D1 with a change.

- [x] **D1 (changed). A missing `languages` block means HTTP-only to the portal commands. `"languages": {}` is a validation error**, as it is today: an empty block names nothing, and is more likely a mistake than a choice. The draft treated both as HTTP-only.
- [x] **D2.** No `http` key. `languages` stays the project's one list of SDK languages, shared with `sdk publish` and the plugin commands. Accepted with it: `sdk publish` and `plugin generate` write to that block, so either one turns an HTTP-only portal into an SDK portal on its next build.
- [x] **D3.** When nothing the portal shows needs the server (no languages and no bundled plugin), the CLI skips the zip and the `/portal-artifacts` call. codegen-v2 stays as it is. Accepted with it: an HTTP-only build still needs sign-in and the on-prem portal entitlement, and codegen-v2 records no tracking event for it (Q1). Because D4 refuses a bundled plugin with no languages first, the check comes down to "no languages" (3.3).
- [x] **D4.** A bundled plugin (a `plugin` block, no `portal.pluginUrl`) with no languages is refused when the source is read, because codegen-v2 cannot build a plugin from no languages. Accepted with it: a project the quickstart made carries a placeholder `plugin` block, so going HTTP-only by hand means removing both `languages` and `plugin`, which the D4 message says. The quickstart must not end in this refusal: D7 and D12 see to it.
- [x] **D5 (revised 2026-12-02). A hosted plugin with no languages is refused, as a bundled one is (D4).** A context plugin works from the project's SDKs, so a portal without them takes no plugin of either kind, and the build stops with an error (3.2). Refusing the `pluginUrl` rather than ignoring it keeps one rule for both kinds, and tells the author why there is no plugin page instead of silently dropping a setting they wrote.
  - **Accepted with it:** a portal can no longer link a hosted plugin without also building SDK pages, the setup the first D5 protected (SDK docs hosted elsewhere, plugin linked from here). A `languages` block is the only way to keep the plugin page.
  - Planned in [this comment](https://github.com/apimatic/apimatic-io/issues/2359#issuecomment-7338927390) and approved in [this one](https://github.com/apimatic/apimatic-io/issues/2359#issuecomment-7339247394). Section 11 says where each point of the approval landed.
  - *First decided on 2026-11-27 as "build the page and drop the 'Supported languages' heading", because the CLI cannot know a hosted plugin's languages. Built in step 4, reverted in step 8.*
- [x] **D6. Quickstart: an empty selection builds an HTTP-only portal**, and the prompt says so before the question is answered (3.7). Cancelling (Ctrl+C) still cancels. Today both reach `!languages?.length` and cancel ([`quickstart.ts:124`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/actions/quickstart.ts#L122-L127), [`:212`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/actions/quickstart.ts#L211-L215)), so the two have to be told apart.
- [x] **D7. Quickstart writes no `plugin` block for an HTTP-only answer.** The quickstart always writes a placeholder `plugin` block ([`:116`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/actions/quickstart.ts#L116), [`:221`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/actions/quickstart.ts#L221)), and its last step runs `portal serve` itself ([`:243`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/actions/quickstart.ts#L243)). Without this change, D4 refuses the project the quickstart just made and the quickstart fails on its own last step. In the adopt flow, the language question moves ahead of `addMetadataIfMissing`, so the answer is known before the block is written. *(Amended 2026-12-03, PR review: both flows ask the question once, where they meet, and `addMetadataIfMissing` writes nothing to a file that names no language (3.7).)*
- [x] **D8 (replaced, follows from the changed D1). Quickstart writes no `languages` block for an HTTP-only answer, and `languagesMissing()` stays as it is.** The draft wrote `"languages": {}` to mark the choice, which D1 now refuses. An empty block already in the file has to go too, or the quickstart's own serve step refuses the project. With nothing in the file to mark the choice, re-running the quickstart on an HTTP-only project asks the language question again: see Q4.
- [x] **D9. One info line when a build goes HTTP-only.** Because of D1, a forgotten `languages` block now builds without complaint instead of failing. The line *"No SDK languages in apimatic.json: building a portal without SDKs."* costs nothing and catches the mistake. It is shown once per build or serve, not on every config reload. Reworded on 2026-11-30 from "building an HTTP-only portal", so that no message uses the term (answer 7).
- [x] **D10. `namesNone` moves from `PortalLanguages` to `languages-block.ts`.** [`plugin-config-context.ts:124`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/plugin-config-context.ts#L123-L124) calls it, and under the changed D1 the portal's empty-block check may call it too, so it belongs beside `languagesOf` rather than on a portal class.
- [x] **D11. The comment at [`portal-source-context.ts:326-330`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal-source-context.ts#L325-L330) is rewritten.** It says the `plugin` block "never fails a build", which D4 makes untrue. The other comments this change makes untrue are listed in 3.8.

### Proposed in answer to the review on 2026-11-27, confirmed on 2026-11-30

- [x] **D12. The quickstart offers no HTTP-only answer to a project that bundles a plugin** (review point 2). D7 keeps the quickstart from writing a `plugin` block for an HTTP-only answer, but the adopt flow can find one already there, in a project whose `languages` block was removed by hand (one the quickstart made earlier, for example). A platform download never takes this path: it ships all three languages and no `plugin` block (answer 8). An empty answer there ends in the D4 refusal at the quickstart's own serve step. So the adopt flow reads, before the question, whether the project bundles a plugin: a `plugin` block and no `portal.pluginUrl`, the rule [`pluginSource()`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal-source-context.ts#L352-L359) applies, shared rather than copied. If it does, the multiselect requires at least one language, and a line before it says why:
  > apimatic.json has a 'plugin' block, and a context plugin is built from SDK languages, so pick at least one. To build a portal without SDKs, remove 'plugin' and run the quickstart again.

  Chosen over refusing the empty answer once given, because a refusal wastes a run the user has just answered (answer 1). The quickstart does not remove the block itself: it cannot tell its own placeholder from a block the user filled in, and only a hand-edited project takes this path, so the code would not pay for itself.

  *(Amended 2026-12-02, with the revised D5: no answer without SDKs is offered to a project with a plugin of either kind. The adopt flow reads which plugin settings the file holds, as written (`pluginSettings()`), and the line before the question names `plugin`, `portal.pluginUrl` or both, in one of three wordings (3.7).)*

  *(Amended 2026-12-03, PR review: `pluginSource()` takes those settings too, so the file's plugin settings are read in one place (3.2).)*
- [x] **D13. Under `portal serve`, removing the last language behaves as removing any language does today, and is not fixed here** (review point 5). On the next save the SDKs section and its pages go. The reference's SDK sample tabs and the downloads stay until the preview restarts: [`applyConfig`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/infrastructure/portal-project-service.ts#L309-L328) rewrites only the appearance files and the generated pages, and `code-samples.json` and the downloads are written once, in `prepare`. With the last language gone, the preview shows a portal that `portal generate` would not build; with one of two gone, it already does. A fix (rewriting the samples and downloads on a save) applies to every removed language, so it belongs in its own change, tracked in apimatic/apimatic-io#2361 (answer 2), reproduced by hand on 2026-11-30. Section 4 tests the behaviour as it is.

## 3. Changes, in the order a build runs

### 3.1 Read `apimatic.json`: [`src/types/portal/portal-languages.ts`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal/portal-languages.ts#L12-L47)

Narrow the check at `:33` to a block that is present and empty, and replace the `REQUIRED` message at `:14`. A missing block gives a `PortalLanguages` with no SDKs; an empty one is still an error (D1). Draft message:

> 'languages' names no SDK language. Add one, for example "languages": { "typescript": {} }, or remove 'languages' to build a portal without SDKs.

The checks for an unsupported or unknown key stay. `LANGUAGES_EXAMPLE` stays, because this message, the plugin commands and the D4 message use it. *(Amended 2026-12-03, PR review: the "Add one … or remove …" clause this message shares with the plugin refusals (3.2) is written once, by `addLanguagesOrRemove()`, now in `portal-languages.ts` (section 12). The advice is unchanged: with a plugin set, removing 'languages' leads to the plugin refusal, which then names what else to remove.)*

### 3.2 Refuse a bundled plugin with no languages: [`src/types/portal-source-context.ts` `parseSettings`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal-source-context.ts#L325-L359)

Once languages and config parse, if `languages.value.listed()` is empty and `pluginSource(...)` is `{ kind: 'bundled' }`, add an error to the same `invalidConfig` list. The check runs only after the languages parse, and D1 refuses an empty block, so the message shows only when the block is missing (answer 7). *(Amended 2026-12-01, after the branch review: the check no longer waits for the config to parse. A `plugin` block in a file whose `portal` block has no `pluginUrl` key counts as bundled, read from the file as written, so the refusal shows in the same run as the `portal` block's own errors. A `pluginUrl` of any value counts as hosted. The quickstart's D12 question reads the file the same way.)*

> 'plugin' builds a context plugin from the project's SDK languages, and apimatic.json has no 'languages' block. Add one, for example "languages": { "typescript": {} }, or remove 'plugin' to build a portal without SDKs.

Under `portal serve` the same check runs on every config save, so adding a `plugin` block to an HTTP-only portal is refused through the existing `configRejected` path. Rewrite the method comment as D11 says.

*(Amended 2026-12-02, with the revised D5: the check covers a plugin of either kind.)*
- `pluginSettingsIn()` reads the file as written and names `plugin`, `portal.pluginUrl` or both. It replaces the bundled-only reading, and a `pluginUrl` of any value counts.
- The check keeps D4's `languages.isOk()` condition, so an empty block shows only D1's error (section 11, point 3).
- A bundled plugin alone keeps the message above. A `pluginUrl` gets its own:

  > 'portal.pluginUrl' links a context plugin for the project's SDK languages, and apimatic.json has no 'languages' block. Add one, for example "languages": { "typescript": {} }, or remove 'portal.pluginUrl' to build a portal without SDKs.

  When the file also has a `plugin` block, the message ends "…or remove 'portal.pluginUrl' and 'plugin' to build a portal without SDKs", because removing the `pluginUrl` alone would leave a bundled plugin for this same check to refuse.

*(Amended 2026-12-03, PR review, with the same messages and results:)*
- The condition is `pluginSettings !== 'none' && !document.has('languages')`, which reads like the message. It gives what `languages.isOk()` gave for a missing, empty, `null` or filled block, so a block that is there and refused (empty, `null`, a list, an unknown language) still shows only its own error.
- `pluginSource()` takes the plugin settings rather than reading the file again: a `pluginUrl` is hosted, and `'plugin'` alone is bundled.
- One function writes the three messages, from what the setting does and what to remove.

### 3.3 Decide the generated pages: [`src/types/portal/generated-pages.ts`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal/generated-pages.ts#L77-L150)

- `sections()` (`:88`) includes `SDK_SECTION` only when `sdks.length > 0`.
- `pages()` (`:99`) writes the SDKs index page and the language pages only then.
- `navigationFiles()` follows `sections()`, so it needs no change.
- Add `needsArtifacts(): boolean`, true when `sdks.length > 0`. It drives 3.4. The plugin is not consulted (review point 4): D4 refuses a bundled plugin with no languages when the source is read, so by the time `prepare-project` asks, a bundled plugin always comes with a language, and a hosted plugin needs nothing from the server.
- `pluginPage()` (`:139`): see 3.6.
- The class comment (`:77-80`) and the one on `pluginPage()` (`:138`) describe the old rule: see 3.8.

`makesSameSectionsAs` already compares sections, so adding or removing the last language under `portal serve` triggers the content recheck ([`serve.ts:85`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/actions/portal/serve.ts#L83-L89)). An `apimatic:sdks` entry in a user's `nav.json` then names nothing. Both the CLI and the template already handle that ([`content-tree.ts:264`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal/content-tree.ts#L263-L267), [template `navigation.ts:291`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/portal-template/src/lib/navigation.ts#L285-L298)), as they do for `apimatic:plugin` today. The scaffolded `nav.json` lists every token ([`portal-source-context.ts:467`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal-source-context.ts#L464-L468)), so for an HTTP-only portal this is the normal path, not an edge case.

### 3.4 Fetch the artifacts: [`src/actions/portal/prepare-project.ts:86-114`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/actions/portal/prepare-project.ts#L84-L125)

When `source.value.generatedPages.needsArtifacts()` is false, skip `project.buildZip` and `artifactsService.generate`, and continue with `PortalArtifacts.none()` ([`portal-artifacts.ts:23`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal/portal-artifacts.ts#L22-L25)). That method was written for this case and nothing calls it today.

The skip is an `if` around the two calls, in the callback where they are now, not a helper (review point 7). `.ai/instructions.md` allows no private instance methods, and a `private static` would take most of the action's fields as arguments to save a few lines. Sketch:

```ts
let artifacts = PortalArtifacts.none();
if (source.value.generatedPages.needsArtifacts()) {
  const build = await project.buildZip(artifactsDirectory);
  if (build.isErr()) {
    this.prompts.sourceNotZipped(build.error, sourceDirectory);
    return ActionResult.failed();
  }
  const generated = await this.prompts.generateArtifacts(this.artifactsService.generate(build.value /* , … */));
  if (generated.isErr()) {
    return ActionResult.failed();
  }
  artifacts = generated.value;
}
```

The rest of the callback (`codeSamples`, `missingFrom`, `prepare`) then reads `artifacts` instead of `artifacts.value`. With `none()`, its checks pass trivially.

The entitlement check (`:56`) is a separate, earlier call and still runs. The D9 info line is printed here, beside the other source notices (`:72-78`).

Under `portal serve`, the `artifacts` captured at start are `none()`, so adding a first language is refused with the restart message ([`serve.ts:151`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/actions/portal/serve.ts#L150-L155), `editNeedsRestart`). That is already what happens to any language added during a preview.

### 3.5 Write the project: [`src/infrastructure/portal-project-service.ts:127-143`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/infrastructure/portal-project-service.ts#L127-L143)

Create `generated/` (`GENERATED_DIRECTORY_NAME`) and `generated-includes/` (`GENERATED_INCLUDES_DIRECTORY_NAME`) before the pages and fragments are written, the same way `contentDirectory()` creates the copy of `content/`. Today a language guarantees both. Without one:

- `generated/` gets nothing when there is no plugin either, since `pages()` is empty. The template reads it through `defineDocs({ dir: 'generated' })` ([`source.ts:28`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/portal-template/src/lib/source.ts#L26-L29)).
- `generated-includes/` gets nothing, since [`writeFragments`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/infrastructure/portal-project-service.ts#L204-L209) creates it only when there is an SDK doc to write (review point 3). The template's stylesheet names it in an `@source` line ([`app.css:24`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/portal-template/src/styles/app.css#L24)).

Nobody has tried whether the template tolerates either directory missing, and creating both settles it. The CLI side already copes with their absence: `removeStale` lists `generated/` through [`file-service.ts:252`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/infrastructure/file-service.ts#L252-L270), which reports an unreadable directory as empty.

### 3.6 Hosted plugin page: [`portal-pages/context-plugin.mdx:16`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/portal-pages/context-plugin.mdx) and `pluginPage()` (D5)

`PageValues` allows only strings and lists of records ([`page-template.ts:9`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal/page-template.ts#L6-L11)), and tag names cannot contain dots, so `{{#languages.length}}` is not available. Pass a one-item list as a flag (for example `supportedLanguages: [{}]`, or `[]` when there are none) and wrap the heading and the `<PluginLanguages>` block in `{{#supportedLanguages}}…{{/supportedLanguages}}`. The inner `{{#languages}}` still resolves from the root context. The rest of the page talks about "this API's SDKs", which still reads correctly for a plugin built elsewhere.

*(Reverted 2026-12-02 in step 8, with the revised D5: a plugin page is now built only with at least one language. So the flag and the template section are gone, and the comment on `pluginPage()` is back to "Every language the portal supports can be carried by a plugin, so the page lists them all.", which is true again. The page's talk of "this API's SDKs" now always has SDKs behind it.)*

### 3.7 Quickstart: [`src/actions/quickstart.ts`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/actions/quickstart.ts#L108-L135), [`src/prompts/quickstart.ts`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/prompts/quickstart.ts#L240-L260) (D6–D8, D12)

- `selectLanguages()`: the hint about an empty selection goes in the prompt's `message`, so it is read before the answer (review point 1). The message (answer 7; today it is "Which languages should your portal include?"):
  > Which SDK languages should your portal include? Untick them all for a portal without SDKs.

  The action passes whether a portal without SDKs is offered (D12). When it is not, the message is its first sentence alone, the D12 line is logged before the prompt, and `required` is true.

  *(Amended 2026-12-02, with the revised D5:)* The D12 line is its own prompts method, `pluginNeedsLanguages(settings)`. The action calls it before `selectLanguages()` with the plugin settings the file holds, and `selectLanguages()` keeps its boolean. A separate method lets each wording have a prompts test, because the multiselect cannot be stubbed there (section 11, points 1 and 2). The three wordings:
  > *`plugin`:* apimatic.json has a 'plugin' block, and a context plugin is built from SDK languages, so pick at least one. To build a portal without SDKs, remove 'plugin' and run the quickstart again.
  >
  > *`portal.pluginUrl`:* apimatic.json sets 'portal.pluginUrl', which links a context plugin for the project's SDK languages, so pick at least one. To build a portal without SDKs, remove 'portal.pluginUrl' and run the quickstart again.
  >
  > *Both:* apimatic.json has a 'plugin' block and sets 'portal.pluginUrl', and a context plugin needs the project's SDK languages, so pick at least one. To build a portal without SDKs, remove both and run the quickstart again.
- The "… are coming soon" hint moves before the prompt, outside `message` (answer 9). Today it is logged once the multiselect has resolved ([`:249-253`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/prompts/quickstart.ts#L249-L253)), but it explains why the list has three languages. When the D12 line shows too, the D12 line comes first and the hint sits directly above the list.
- Both flows tell a cancel (`undefined`) from an empty selection (`[]`). Only a cancel goes to `noLanguagesSelected()`, which becomes the cancel message, or is removed if the generic cancel covers it. *(Amended 2026-12-01, after the manual test: it is now `languageSelectionCancelled(projectDirectory)` and says "Quickstart cancelled. To choose the SDK languages and build the portal later, run apimatic quickstart from inside '<project>'." `src` is already written by then, and the quickstart run from inside the project picks up at this question.)*
- **Start flow (`:211-225`):** an empty selection writes neither block. `recordLanguages` and `upsertMetadata(PLACEHOLDER_METADATA)` run only when a language was chosen (D7, D8). Nothing has written a `plugin` block at that point, so HTTP-only is always offered.
- **Adopt flow (`:108-135`):** read first whether the project bundles a plugin (D12). Then, when `languagesMissing()`, ask the language question, offering HTTP-only only when there is no bundled plugin *(amended 2026-12-02: no plugin of either kind)*. Call `addMetadataIfMissing` only if a language was chosen or the config already names one (D7). An empty answer writes no `languages` block, and removes an empty one already in the file, which D1 would refuse at serve time (D8).
- [`PluginConfigContext.languagesMissing()`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/plugin-config-context.ts#L182-L185): unchanged. It is true for a missing block and for an empty one, so the question is asked in both cases (D8).
- *(Amended 2026-12-03, PR review: the two flows no longer ask on their own. Both end in `completeProject`, which, when `languagesMissing()`, shows the D12 line for the plugin settings the file holds and asks the question once. It then calls `addLanguagesIfMissing` and `addMetadataIfMissing`. `addMetadataIfMissing` writes nothing to a file that names no language, so an empty answer writes neither block in either flow, and the start flow no longer calls `recordLanguages` or `upsertMetadata`.)*
- Check `nextSteps` and the other quickstart copy for anything that promises SDKs.

### 3.8 Cleanups and stale comments (D10, D11, review point 9)

- Move `namesNone` to [`src/types/apimatic-config/languages-block.ts`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/apimatic-config/languages-block.ts#L41-L42) beside `languagesOf`, and update its callers (D10).
- Rewrite the comments this change makes untrue, in the step that makes them untrue:
  - [`portal-source-context.ts:326-330`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal-source-context.ts#L325-L330): the `plugin` block "never fails a build" (D11, step 3).
  - [`portal-source-context.ts:378-382`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal-source-context.ts#L378-L383): the scaffold "writes everything … but the `languages` block, which the user adds by hand", as if a build needed the block (step 3).
  - [`generated-pages.ts:77-80`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal/generated-pages.ts#L77-L80): "the SDKs page and one page per language", now only when there is a language (step 3).
  - ~~[`generated-pages.ts:138`](https://github.com/apimatic/apimatic-cli/blob/bab883c9/src/types/portal/generated-pages.ts#L138): "so the page lists them all", which under D5 can be none (step 4).~~ *(Dropped 2026-12-02: under the revised D5 the comment is true again.)*

## 4. Tests

| File | Change |
| --- | --- |
| `test/types/portal/portal-languages.test.ts` | "is required…" (`:16`) becomes "accepts a missing block". "needs at least one entry" (`:23`) stays an error and checks the new message (D1). |
| `test/types/portal/generated-pages.test.ts` | No languages: no SDK section, pages or `nav.json`. `needsArtifacts` is true with a language and false without one, whatever the plugin. ~~Hosted plugin with no languages: no heading.~~ *(Reverted with D5, 2026-12-02. The PR review of 2026-12-03 found two leftovers, now dropped: a test of a hosted plugin's pages with no languages, a config 3.2 refuses, and a `## Supported languages` assertion in `portal-pages-service.test.ts`.)* |
| `test/types/portal-source-context.test.ts` | Bundled plugin with no languages is refused with the D4 message. ~~Hosted plugin with no languages is accepted.~~ *(Amended 2026-12-02: a hosted plugin with no languages is refused with its own message, which names both settings when the file has both, under `portal serve` too and beside a `pluginUrl`'s own error. An empty block shows only D1's error, whichever plugin is set. `pluginSettings()` names the settings as written.)* *(Amended 2026-12-03, PR review: an empty, `null`, list or unknown-language block shows only its own error, with either kind of plugin.)* |
| `test/types/plugin-config-context.test.ts` | *(Added 2026-12-03, PR review:)* `addMetadataIfMissing` leaves a file with no `languages` block, or an empty one, as it is. |
| `test/actions/portal/prepare-project.test.ts` | No languages: no zip, no service call, `none()` handed on, D9 line printed. With a language, the service is called as today. No test for a bundled plugin without languages, which D4 refuses before this runs (review point 4). |
| `test/infrastructure/portal-project-service.test.ts` | `generated/` and `generated-includes/` exist when no pages and no fragments are written. |
| `test/infrastructure/portal-pages-service.test.ts` | Writing no pages into an existing `generated/` removes the stale `sdks/`. |
| `test/actions/quickstart.test.ts` | Start flow, empty selection: no `languages` block, no `plugin` block, serve runs. Cancel still cancels. Adopt flow, empty answer with an empty `languages` block in the file: the block is removed. Adopt flow with a bundled `plugin` block and no languages: HTTP-only is not offered and the D12 line is shown; ~~with a hosted plugin it is offered (D12).~~ *(Amended 2026-12-02: with a hosted plugin, or both, it is not offered either, and the D12 line is given the settings the file holds.)* |
| `test/prompts/quickstart.test.ts` | The D12 line in each of its three wordings (added 2026-12-02, section 11, point 2). |
| `test/actions/portal/serve.test.ts` | First language added during serve: restart message. Last language removed during serve: the SDKs section and its pages go, and `code-samples.json` and the downloads are left as they were until a restart (D13). |
| `test/e2e/portal-build.test.ts` | A build with no `languages` succeeds, has no `/sdks` route, and its reference page has the cURL tab. This settles the template questions in 3.5. |

### Browser check: a regression run of apimatic/v4-test-automation (review point 6)

`portal_tests.yml` runs that suite's Playwright tests against every push to `dev`. All six of its builds (`apimatic`, `auth`, `codegen-oas30`, `codegen-oas31`, `codegen-requests`, `petstore`) declare `languages`, so the suite never builds a portal without SDKs and should pass unchanged. The QA team maintains the suite and adds a feature's tests after its release, so this work adds none. *(Amended 2026-12-02: this section had this work add a build with neither `languages` nor `plugin` to the suite and open a suite PR (answer 3). The suite is the QA team's regression suite, which covers a feature once it is released, so it is left as it is, and its part of the gate is the run below.)*

Before the CLI PR merges, run "Portal automation tests" by hand on the CLI branch, with `tests_ref` left at the suite's `main`. The run gates the merge when it fails nothing that the latest `dev` run passes.

The whole run cannot be the gate: the last two pushes to `dev` each failed one unrelated test, the petstore `llms-full.txt` baseline on [27 Nov](https://github.com/apimatic/apimatic-cli/actions/runs/45972158357) and the nav.json visual test TC-16c-2 on [24 Nov](https://github.com/apimatic/apimatic-cli/actions/runs/45341145918). Compare with the latest `dev` run on the day, since `dev` may have changed, and run it again if `dev` moves before the merge.

Passed on 2026-12-02: [run 46811332398](https://github.com/apimatic/apimatic-cli/actions/runs/46811332398), on `c123f78c`, fails nothing that [the `dev` run](https://github.com/apimatic/apimatic-cli/actions/runs/46621355814) on the same base (`22828822`) passes. Its one failure, the petstore `llms-full.txt` baseline, fails on `dev` too. Its visual tests pass; the `dev` run never reached them, because a network error stopped its portal generation.

*(Amended 2026-12-02: step 8 changes code after that run, including `portal-pages/context-plugin.mdx`, which the template renders. So the run is due again before the merge, and step 7 is unticked until it passes (section 11, point 6).)*

Passed again on 2026-12-02 at `e4a96dbb`. [Run 46846473238](https://github.com/apimatic/apimatic-cli/actions/runs/46846473238), with its two attempts on the same commit, fails nothing that the `dev` run passes. The petstore `llms-full.txt` baseline fails in both attempts, as it does on `dev`. Two other failures came from the test environment, and each passed in the other attempt:
- **Attempt 1:** TC-01's `beforeAll` went past the suite's 300 s limit while generating its portal, so its two sibling tests did not run. In attempt 2, all 38 nav.json tests pass.
- **Attempt 2:** the visual job's portal generation hit the same `ECONNRESET` that stopped the `dev` run. In attempt 1, its 14 visual tests pass.

## 5. Docs and plans that state the old rule

- `.ai/plans/generated-pages.md:46` (the block "required since #355"), `:184` (`generated/` always holds `sdks/index.mdx`) and `:818` ("impossible today, since at least one…").
- `.ai/plans/portal-config.md:56`, `:90`, `:206` list `languages` as required for the portal, with at least one entry.
- `.ai/plans/apimatic-config.md:37`: the portal "requires `portal` and at least one entry in `languages`".
- `.ai/plans/portal-navigation.md:97` and `:220`: a required `languages` property, "at least one entry keyed by a known language".
- `apimatic.schema.json`: the `languages` description should say that a missing block builds a portal without SDKs and an empty one is refused (D1). Editors show it, so it uses the user-facing phrase. The schema keeps allowing an empty block, with no `minProperties: 1`: it is shared by every command, and `schema.test.ts` holds that a file `sdk publish` alone wrote stays valid, leaving the portal's rule to the portal command (decided in step 6).
- apimatic-docs: `v4/src/content/generate-developer-portals/apimatic-json-reference.mdx` already lists `languages` as not required, so it needs a sentence on what a missing block builds (a portal without SDKs; an empty block is refused), not a correction. *(Amended 2026-12-02: it should also say that a plugin of either kind needs a `languages` block (section 11, point 7).)* *(Amended 2026-12-03: the PR review asks this work to open that apimatic-docs PR, covering the three rules: a missing block builds a portal without SDKs, an empty one is refused, and a plugin of either kind needs languages (section 12).)*
- The `portal generate` description, and the README generated from it: "whose 'languages' block gives the portal a page for each SDK language" gains "(leave it out for a portal without SDKs)" (added in step 6). *(Amended 2026-12-02: it also gains "A plugin of either kind needs the 'languages' block." (added in step 8).)*
- `apimatic.schema.json`, added 2026-12-02 in step 8: the `pluginUrl` and `plugin` descriptions end "The portal commands refuse it without a 'languages' block.", as the `languages` description says of an empty block.
- Code comments: see 3.8.

## 6. Implementation steps

Branch from `origin/dev`. Built top-down, as apimatic/apimatic-cli#473 was (review point 7): each step changes code a command already calls, so no step adds code that waits for a later one, and every commit builds and passes on its own.

- [x] **1. Move `namesNone`** (3.8, D10). A refactor with its one existing caller.
- [x] **2. `generated/` and `generated-includes/` always exist** (3.5). `prepare` runs it on every build.
- [x] **3. Accept a portal with no SDK languages** (3.1 to 3.4, D9, D11 and the step-3 comments of 3.8). Written from the outside in: first a failing `prepare-project` test for a project with no `languages`, then 3.4, 3.3, 3.1 and 3.2 until it passes. This is the user-facing change, in one commit (answer 4): accepting a missing block alone would send a config with no languages to codegen-v2, which rejects it, so the user would get a server error in place of today's local one, and the other parts cannot be reached until the block is accepted. The e2e build (section 4) can follow as a commit of its own, to keep this diff smaller.
- [x] **4. Hosted plugin page without a language list** (3.6, D5). Reachable once step 3 lands. *(Reverted by step 8.)*
- [x] **5. Quickstart builds a portal without SDKs** (3.7, D6–D8, D12), with the "coming soon" hint moved before the prompt (answer 9).
- [x] **6. Docs and plans** (section 5), in this repo. The apimatic-docs sentence is left to the CLI PR's review, which decides who writes it and when. *(Amended 2026-12-02: it was to go with step 7.)*
- [x] **7. Regression run** of apimatic/v4-test-automation (section 4): run the suite's `main` against the CLI branch before the CLI PR merges, and pass the gate. Passed on 2026-12-02 at `c123f78c`, and again after step 8 at `e4a96dbb` (run 46846473238, two attempts). *(Amended 2026-12-02: this step was to open a suite PR with an HTTP-only build.)*
- [x] **8. No plugin without languages** (the revised D5, D12, 3.2, 3.6, 3.7; section 11). A hosted plugin with no languages is refused as a bundled one is, the quickstart offers no answer without SDKs to a project with either, and step 4 is reverted by hand. One commit, tests first.
- [x] **9. The PR review of 2026-12-03** (section 12): three commits that change no behaviour (the plugin settings read once and the refusals written in one place; the quickstart's question asked once; two leftover test lines dropped), then this plan.

PR title (squash-merged, so it becomes the release line): `feat(portal): build a portal with no SDK languages`.

## 7. Open questions

- [x] **Q1. codegen-v2's post-generation step.** Answered from the code: [`PostGeneration.cs:42-53`](https://github.com/apimatic/codegen-v2/blob/2c9632175a7bf835a5942b4d2298fdb8a72a818d/src/CodegenV2.Func/Application/Features/PostGeneration.cs#L42-L53) publishes a `PortalArtifactsGenerationV4Success`, `…Failed` or `…Exception` tracking event (user, user agent, languages), then delivers the callback when the caller gave one. Nothing in that step bills or meters; where the tracking handler sends the event was not traced. So an HTTP-only build is not counted there, and the CLI's own telemetry records only failed commands. D3 is confirmed with that known. If a count is wanted later, an event sent by the CLI is the alternative to sending the run.
- [x] **Q2. Confirm D5–D11.** Done, see section 2.
- [x] **Q3. Wording.** Settled on 2026-11-30 (answer 7). The empty-block message in 3.1 stays as drafted. The D4 message (3.2), the quickstart message (3.7) and the D12 line were reworded, and the D9 line was reworded to match, so no message says "HTTP-only".
- [x] **Q4. Re-running the quickstart on an HTTP-only project.** Nothing in the file tells "chose HTTP-only" from "not asked yet" (D1, D8), so the quickstart asks the language question again, and its multiselect starts with every language ticked: pressing Enter adds all three. Accepted, with no marker (answer 6): a marker is the `http` key D2 ruled out, under another name. Re-running the quickstart on an existing project is rare, and the question is on screen.
- [x] **Q5. Confirm D12 and D13.** Both confirmed (answers 1 and 2).
- [x] **Q6. The browser check (step 7).** This work adds the HTTP-only build and opens the suite PR, and the suite's maintainer merges it. Its run gates the CLI PR in a narrower form than proposed: the new tests pass, and nothing fails that `dev` passes (answer 3, section 4). *(Amended 2026-12-02: the suite is maintained by the QA team, who add a feature's tests after its release, so this work adds no build and opens no suite PR. The gate is a regression run of the suite's `main`: nothing fails that `dev` passes.)*

## 8. Not verified

- ~~No portal has been built without `languages`.~~ Built in step 3's e2e (`test/resources/portal-inputs/without-sdks`): no `/sdks` page or tab, the cURL sample on an operation page, no downloads. The template needed no change.
- Whether the template tolerates a missing `generated/` (`defineDocs`) or `generated-includes/` (the stylesheet's `@source`): moot, since step 2 creates both; still untried.
- The platform's downloaded builds: answered from the code (answer 8). The platform app builds a download from apimatic/sample-docs-as-code-portal (`PORTAL_TEMPLATE_REPO_CLEAN_ZIP_URL`), whose `v2` branch ships [`src/apimatic.json`](https://github.com/apimatic/sample-docs-as-code-portal/blob/v2/src/apimatic.json) with all three languages and no `plugin` block. The address was read from the app's local env files, not from the deployed configuration. D12 covers the case either way.
- Where codegen-v2's tracking handler sends its events (Q1).
- apimatic/v4-test-automation: checked on 2026-11-27 that all six builds declare `languages`. What each of its tests covers was not read.

## 9. Review points of 2026-11-27, and where they landed

| # | Point | Landed in |
| --- | --- | --- |
| 1 | The quickstart hint appears after the answer | 3.7 (hint in the prompt's `message`), D6 |
| 2 | The quickstart can still end in the D4 refusal | D12, 3.7, section 4 |
| 3 | `generated-includes/` goes missing as well | 3.5, step 2 |
| 4 | `needsArtifacts()` has a half no command can reach | 3.3 (plugin clause dropped), section 4 |
| 5 | Removing the last language under `portal serve` | D13, section 4 |
| 6 | No browser check is planned | Section 4, step 7, Q6 |
| 7 | Private method; code with no caller | 3.4 (an `if`, no helper), section 6 (reordered top-down) |
| 8 | Stale base commit | Header; every link re-pinned to `bab883c9` |
| 9 | Section 5 incomplete | Section 5; comments in 3.8 |

## 10. Answers of 2026-11-30, and where they landed

The questions are in [this comment](https://github.com/apimatic/apimatic-io/issues/2359#issuecomment-7217437602), and the answers in [this one](https://github.com/apimatic/apimatic-io/issues/2359#issuecomment-7269488543).

| # | Question | Answer | Landed in |
| --- | --- | --- | --- |
| 1 | D12: offer no HTTP-only answer, or refuse it once given | Do not offer it | D12 |
| 2 | D13: fix it here or not | Not here; file a follow-up issue | D13, apimatic/apimatic-io#2361 |
| 3 | Browser check: who adds it, and is it a gate | This work adds it and the suite's maintainer merges it; a narrower gate. *Amended 2026-12-02: the QA team adds it after the release, and the gate is a regression run* | Section 4, step 7, Q6 |
| 4 | Step 3 in one commit | Yes; the e2e build may follow on its own | Step 3 |
| 5 | An `if` with `let artifacts`, not a helper | Yes | 3.4 (unchanged) |
| 6 | Q4: re-running the quickstart | Accept it, no marker | Q4 |
| 7 | Wording | Three messages reworded, and "HTTP-only" kept out of messages; D9 reworded to match | Section 1, D9, D12, 3.2, 3.7, section 5, Q3 |
| 8 | Platform downloads with a `plugin` block and no `languages` | Never, as far as the code shows | D12, section 8 |
| 9 | The "coming soon" hint shows after the answer | Move it before the prompt, in the same step | 3.7, step 5 |

## 11. Points of 2026-12-02 on the revised D5, and where they landed

The plan is in [this comment](https://github.com/apimatic/apimatic-io/issues/2359#issuecomment-7338927390). It was approved, with these points, in [this one](https://github.com/apimatic/apimatic-io/issues/2359#issuecomment-7339247394).

| # | Point | Landed in |
| --- | --- | --- |
| 1 | The quickstart must know which plugin setting is there, not just whether there is one | `pluginSettings()` (rather than `hasPlugin()`, as it no longer answers yes or no) names the settings as written, as one value: `'none'`, `'plugin'`, `'portal.pluginUrl'` or `'both'`. The refusal (3.2) and the D12 line each look up their wording by that value in a `Record`, so a case left out fails to compile (from the branch review of 2026-12-02). The D12 line is its own prompts method, `pluginNeedsLanguages(settings)`, called by the action before `selectLanguages()`, which keeps its boolean. It's a separate method rather than a new argument because clack's `multiselect`, an ESM named export, cannot be stubbed in a prompts test, which point 2 needs. Of the five `calledOnceWith(true\|false)` assertions (five, not six), four stay as they are. The fifth was in "offers a portal without SDKs to a project whose plugin is hosted elsewhere", whose replacement expects `false`. The new tests check `pluginNeedsLanguages`. 3.7, D12 |
| 2 | Draft the D12 line for a hosted plugin, and test all three | 3.7; `test/prompts/quickstart.test.ts`, one test per wording |
| 3 | The same `languages.isOk()` condition as D4 | 3.2; "leaves an empty languages block to its own error, whichever plugin is set". *Amended 2026-12-03: now `!document.has('languages')`, with the same results, and the test covers every refused block (section 12, S2)* |
| 4 | Remove step 4 by hand, and put the original comment back | 3.6, 3.8, step 4; the template and `pluginPage()` match the code before step 4 |
| 5 | More of the plan states the old rule | D12, 3.2, 3.7, three rows of the section 4 table; the optional schema `plugin` and `portal generate` descriptions too (section 5) |
| 6 | Run the regression check again | Section 4; it passes again at `e4a96dbb`, and step 7 is ticked |
| 7 | The apimatic-docs sentence covers the plugin rule | Section 5 |

## 12. The PR review of 2026-12-03, and where it landed

The review is [this one](https://github.com/apimatic/apimatic-cli/pull/498#pullrequestreview-6165561461) on apimatic/apimatic-cli#498. It found no bugs, and nothing in it changes what a user sees.

| # | Point | Landed in |
| --- | --- | --- |
| S1 | Ask the language question once, in `completeProject`, instead of through two helpers split out for Sonar | 3.7, D7. `askLanguages`, `recordSelection`, the `namesLanguages` flag and the start flow's own `selectLanguages(true)` are gone. `addMetadataIfMissing` writes nothing to a file that names no language. |
| S2 | `pluginSettings !== 'none' && !document.has('languages')` | 3.2; the test is now "leaves a languages block it refuses to its own error, whichever plugin is set" |
| S3 | `pluginSource()` takes the plugin settings | 3.2, D12 |
| S4 | One function for the three plugin refusals | 3.2 |
| O1 | Drop the test of a hosted plugin's pages with no languages | Section 4 |
| O2 | Drop the `## Supported languages` assertion the step 4 revert missed | Section 4 |
| O3 | Trim the `addLanguagesIfMissing` comment, or rename it | Trimmed to its reason; the name stays |
| O4 | Share the "Add one … or remove …" clause | 3.1, 3.2; the advice is unchanged |
| O5 | Trim the comment in `PortalLanguages.fromBlock` | Code only |
| O6 | Name `Exclude<PluginSettings, 'none'>` | `SomePluginSettings`, beside `PluginSettings` |
| Docs | Open an apimatic-docs PR for `apimatic-json-reference.mdx` | Section 5 |

The [approving review](https://github.com/apimatic/apimatic-cli/pull/498#pullrequestreview-6170336505) at `5894ee9d` made one optional point ([thread](https://github.com/apimatic/apimatic-cli/pull/498#discussion_r4785070219)): `addLanguagesOrRemove()` writes portal-only wording for portal-only callers, so it moved from the shared `languages-block.ts` to `portal-languages.ts` (3.1). The messages are unchanged.
