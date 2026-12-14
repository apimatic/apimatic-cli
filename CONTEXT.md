# APIMatic CLI

The command-line client that validates API specifications, generates SDKs, and builds documentation portals from a user's `src/` directory.

## Language

### Portal build

**Source directory**:
The user's `src/` directory — `apimatic.json`, `spec/`, `content/`, `static/` — taken as the input to every portal and SDK run, and never written to.
_Avoid_: Build directory, project, workspace, source folder

**Project directory**:
The directory that contains the source directory.
_Avoid_: Build directory, project root

**Portal project**:
The throwaway site assembled for one portal run from the portal template, the source directory and the portal artifacts, and discarded once the run ends.
_Avoid_: Build directory, build project, build tree

**Spec**:
One API description in `spec/`, in any format APIMatic can transform (OpenAPI 3.x, Swagger, Postman Collections, RAML, API Blueprint, etc.), which becomes one section of reference pages in the portal.
_Avoid_: Specification file, API definition

**Spec directory**:
The `spec/` directory in the source directory: every spec, the files they reference, and anything else kept beside them.
_Avoid_: Specs folder, spec folder

**Endpoint**:
An operation addressed by its HTTP method and path template, exactly as the spec writes them.
_Avoid_: Operation ID, route

### Where generation runs

**APIMatic platform**:
The services APIMatic hosts: generation, validation, login and publishing.
_Avoid_: APIMatic's cloud, APIMatic host

**Self-hosted engine**:
A generation service the user runs in their own network, which `APIMATIC_ENGINE_URL` points the CLI at in place of the APIMatic platform.
_Avoid_: On-prem, the customer's engine, local engine

**License token**:
The credential a self-hosted engine accepts, given to the CLI with `--auth-key`.
_Avoid_: auth key, API key (when self-hosted)

### Code samples

**Portal artifacts**:
Everything the APIMatic platform generates for one portal build — SDKs, SDK docs, code-sample catalogs and the context plugin — delivered together as one zip.
_Avoid_: Generation output, SDK bundle

**SDK docs**:
One language's documentation pages, such as "Getting Started", written for that language's SDK.
_Avoid_: Language guide, language docs, docs

**Code-sample catalog**:
One language's code samples for every endpoint of the source directory, keyed by endpoint then by example id.
_Avoid_: Snippet file, samples JSON

**Code sample**:
One language's snippets for one endpoint, each tied to an example id, shown as one tab on the operation page.
_Avoid_: Snippet, usage, request sample

**Example id**:
The key of an OpenAPI `examples:` entry — the request body's, else the first parameter's that names any — which pairs a snippet with the example the portal's selector shows.
_Avoid_: Example name, variant

**Unplaced sample**:
A code sample whose endpoint no spec in the source directory declares.
_Avoid_: Orphan sample, missing operation

### SDK regeneration

**SDK directory**:
The directory `sdk generate` and `sdk publish` write an SDK into, and read back on every later run: the `--destination` itself when one is named, else `<input>/sdk/<language>`.
_Avoid_: Destination, output directory, language directory

**Pristine snapshot**:
One generation's output exactly as the server returned it, stored as a commit under the hidden ref `refs/apimatic/pristine` of the SDK directory's own repository, never on a branch; the base of the next merge.
_Avoid_: Generated snapshot, baseline, original

**Generation record**:
`<sdk>/.apimatic/generation.json`, committed with the SDK, naming the pristine snapshot the directory was last written from. Written with `.apimatic/.gitattributes` beside it, so git merges it as binary and GitHub collapses it in pull requests.
_Avoid_: Lock file, manifest, metadata file

**Custom code**:
Whatever differs between the SDK directory on disk and its pristine snapshot: the developer's edits, additions, deletions and moves, kept by merging the next generation over them.
_Avoid_: Customizations (in code), user changes, overrides

### Mock server

**Stub**:
One request the mock answers and what it answers with: a `success` stub for an exact request, an `error` stub for a declared error asked for with `Prefer: code=`, or an `oauth2` stub describing an authorization server.
_Avoid_: Mapping, mock, fixture

**Stub file**:
A JSON array of stubs, by convention one file per operation, checked against `mock-stubs.schema.json` and the loader's rules.
_Avoid_: Mapping file, mock file

**Stubs directory**:
The directory whose top-level `*.json` files `mock serve` loads, in file-name order: `--stubs`, else `stubs` in the project directory, which is the working directory unless `--input` names another. `mock generate` replaces its contents: `--destination`, else the same `stubs`. `mock serve` fills a stubs directory that is missing or empty, hidden files aside, in the same way before it starts, where the project has an API specification; without one it generates nothing. One that holds other files but no stub file is served as no stubs.
_Avoid_: Stubs folder, data directory, mock directory

**Miss**:
A request that no stub describes, answered 418 and never with a guess.
_Avoid_: Unmatched request, mismatch (the report, not the request)

**Mismatch report**:
The 418 `application/problem+json` body of a miss, naming the closest stub and every difference from it, with a one-line summary in the `X-Mock-Mismatch` header.
_Avoid_: Error response, diff, problem

**Request log**:
The newest 10,000 requests that reached the stubs, with what came of each, read at `/__admin/requests` and cleared with DELETE.
_Avoid_: Journal, admin API (the log is all of it)

**Origin**:
The scheme, host and port the mock listens on, printed after `MOCKSERVER_URL=` for a test harness to read.
_Avoid_: Base URL, address, endpoint
