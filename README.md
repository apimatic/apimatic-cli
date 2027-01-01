@apimatic/cli
=============

The official CLI for APIMatic.

[![oclif](https://img.shields.io/badge/cli-oclif-brightgreen.svg)](https://oclif.io)
[![Version](https://img.shields.io/npm/v/@apimatic/cli.svg)](https://npmjs.org/package/@apimatic/cli)
[![Downloads/week](https://img.shields.io/npm/dw/@apimatic/cli.svg)](https://npmjs.org/package/@apimatic/cli)
[![License](https://img.shields.io/npm/l/@apimatic/cli.svg)](https://github.com/apimatic/apimatic-cli/blob/main/LICENSE)

# Requirements

Node.js 22.14 or newer, for every command. Install with `@2`: on an older Node, npm skips a
`latest` release whose `engines` it fails and a bare `@apimatic/cli` silently installs CLI v1.
With `@2` npm only warns, so the install succeeds and the CLI then refuses to run, naming the
version it found.

Git 2.38 or newer on your `PATH`, for `sdk generate` and `sdk publish` to keep your changes to a
generated SDK across regenerations. Without it the commands still generate, and warn that your
customizations will not persist.

# Getting Started

To get started with APIMatic's CLI using a step by step wizard, run the following command: 

```sh-session
$ apimatic quickstart
```

# Usage
```sh-session
$ npm install -g @apimatic/cli@2
$ apimatic COMMAND
running command...
$ apimatic --help [COMMAND]
USAGE
  $ apimatic COMMAND
...
```

# Self-Hosted Engine

If your organization runs APIMatic's engine in its own network, set `APIMATIC_ENGINE_URL` to the
engine's address, and sign in with your license token:

```sh-session
$ export APIMATIC_ENGINE_URL=https://apimatic-engine.example.com
$ apimatic auth login --auth-key={license-token}
$ apimatic sdk generate --language=typescript
```

In PowerShell, set the variable with `$env:APIMATIC_ENGINE_URL = 'https://apimatic-engine.example.com'`.

The CLI then sends generation and validation to that engine. It makes no calls to the APIMatic
platform and sends no usage data. Install the CLI from npm, or from your organization's npm mirror.

- **Signing in:** store the token with `apimatic auth login --auth-key={license-token}`, or pass
  `--auth-key` to a command, reading the token from a pipeline secret. The stored token replaces
  any APIMatic platform login; set `APIMATIC_CONFIG_DIR` to keep the two apart. Browser login is not
  available.
- **Not available:** `sdk publish` and `publishing profile list` (publish SDKs with each language's
  own tools), and `api transform`. Each says so and exits.
- **`quickstart`:** store your token first. Its sample spec downloads from GitHub; if your network
  cannot reach GitHub, give the path or URL of your own spec.
- **Remote references:** a spec whose `$ref` points at a URL the engine cannot reach fails
  validation; bundle those references into the spec.
- **Proxies and certificates:** if a proxy variable is set, add the engine's host to `NO_PROXY`. If
  the engine's certificate comes from your organization's own certificate authority, set
  `NODE_EXTRA_CA_CERTS` to that authority's PEM file.
- **A refused token:** "Invalid license token provided.", "Authorization has been denied for this
  request.", "Unauthorized access." or "You need to be signed in to generate a portal." means the
  engine refused your token, most often because it has expired, or that no token is stored. Your
  engine's operator can see why the engine refused it in the engine's log. Store a new token with
  `apimatic auth login --auth-key={license-token}`.
  "Your subscription does not include portal generation" or a message naming a language or feature
  "not allowed by your licence" means your token does not cover it.

# Commands
<!-- commands -->
* [`apimatic api transform`](#apimatic-api-transform)
* [`apimatic api validate`](#apimatic-api-validate)
* [`apimatic auth login`](#apimatic-auth-login)
* [`apimatic auth logout`](#apimatic-auth-logout)
* [`apimatic auth status`](#apimatic-auth-status)
* [`apimatic autocomplete [SHELL]`](#apimatic-autocomplete-shell)
* [`apimatic help [COMMAND]`](#apimatic-help-command)
* [`apimatic mock serve`](#apimatic-mock-serve)
* [`apimatic plugin generate`](#apimatic-plugin-generate)
* [`apimatic plugin publish`](#apimatic-plugin-publish)
* [`apimatic portal generate`](#apimatic-portal-generate)
* [`apimatic portal serve`](#apimatic-portal-serve)
* [`apimatic publishing profile list`](#apimatic-publishing-profile-list)
* [`apimatic quickstart`](#apimatic-quickstart)
* [`apimatic sdk generate`](#apimatic-sdk-generate)
* [`apimatic sdk publish`](#apimatic-sdk-publish)

## `apimatic api transform`

Transform API specifications between different formats

```
USAGE
  $ apimatic api transform --format
    apimatic|wadl2009|wsdl|swagger10|swagger20|swaggeryaml|oas3|openapi3yaml|apiblueprint|raml|raml10|postman10|postman2
    0|graphqlschema [--file <value>] [--url <value>] [-d <value>] [-f] [-k <value>]

FLAGS
  -d, --destination=<value>  [default: ./] Directory to save the transformed file to
  -f, --force                overwrite changes without asking for user consent.
  -k, --auth-key=<value>     override current authentication state with an authentication key.
      --file=<value>         Path to the API specification file to transform
      --format=<option>      (required) Specification format to transform API specification into
                             <options: apimatic|wadl2009|wsdl|swagger10|swagger20|swaggeryaml|oas3|openapi3yaml|apibluep
                             rint|raml|raml10|postman10|postman20|graphqlschema>
      --url=<value>          URL to the API specification file to transform (publicly accessible)

DESCRIPTION
  Transform API specifications between different formats

  Transform API specifications from one format to another.
  Supports multiple formats including OpenAPI/Swagger, RAML, WSDL, and Postman Collections.

EXAMPLES
  apimatic api transform --format=openapi3yaml --file=./specs/sample.json --destination=./

  apimatic api transform --format=raml --url="https://petstore.swagger.io/v2/swagger.json" --destination=./
```

_See code: [src/commands/api/transform.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/api/transform.ts)_

## `apimatic api validate`

Validate API specification for syntactic and semantic correctness

```
USAGE
  $ apimatic api validate [--file <value> | --url <value> | -i <value>] [-k <value>]

FLAGS
  -i, --input=<value>     [default: ./] path to the parent directory containing the 'src' directory, which includes API
                          specifications and configuration files.
  -k, --auth-key=<value>  override current authentication state with an authentication key.
      --file=<value>      Path to the API specification file to validate
      --url=<value>       URL to the API specification file to validate (publicly accessible)

DESCRIPTION
  Validate API specification for syntactic and semantic correctness

  Validate the API specification in your 'src/spec' directory, or the one --file or --url points to, to ensure it
  adheres to syntactic and semantic standards.

EXAMPLES
  apimatic api validate

  apimatic api validate --input=./

  apimatic api validate --file=./specs/sample.json

  apimatic api validate --url="https://petstore.swagger.io/v2/swagger.json"
```

_See code: [src/commands/api/validate.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/api/validate.ts)_

## `apimatic auth login`

Login to your APIMatic account

```
USAGE
  $ apimatic auth login [-k <value>]

FLAGS
  -k, --auth-key=<value>  Sets authentication key for all commands.

DESCRIPTION
  Login to your APIMatic account

  Login using your APIMatic credentials or an API Key

EXAMPLES
  apimatic auth login

  apimatic auth login --auth-key={api-key}
```

_See code: [src/commands/auth/login.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/auth/login.ts)_

## `apimatic auth logout`

Clears the local login credentials.

```
USAGE
  $ apimatic auth logout

DESCRIPTION
  Clears the local login credentials.

  Clears the local login credentials. This will also clear any cached credentials from the CLI.

EXAMPLES
  apimatic auth logout
```

_See code: [src/commands/auth/logout.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/auth/logout.ts)_

## `apimatic auth status`

View the currently logged in user.

```
USAGE
  $ apimatic auth status

DESCRIPTION
  View the currently logged in user.

EXAMPLES
  apimatic auth status
```

_See code: [src/commands/auth/status.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/auth/status.ts)_

## `apimatic autocomplete [SHELL]`

Display autocomplete installation instructions.

```
USAGE
  $ apimatic autocomplete [SHELL] [-r]

ARGUMENTS
  [SHELL]  (zsh|bash|powershell) Shell type

FLAGS
  -r, --refresh-cache  Refresh cache (ignores displaying instructions)

DESCRIPTION
  Display autocomplete installation instructions.

EXAMPLES
  $ apimatic autocomplete

  $ apimatic autocomplete bash

  $ apimatic autocomplete zsh

  $ apimatic autocomplete powershell

  $ apimatic autocomplete --refresh-cache
```

_See code: [@oclif/plugin-autocomplete](https://github.com/oclif/plugin-autocomplete/blob/v4.0.6/src/commands/autocomplete/index.ts)_

## `apimatic help [COMMAND]`

Display help for apimatic.

```
USAGE
  $ apimatic help [COMMAND...] [-n]

ARGUMENTS
  [COMMAND...]  Command to show help for.

FLAGS
  -n, --nested-commands  Include all nested commands in the output.

DESCRIPTION
  Display help for apimatic.
```

_See code: [@oclif/plugin-help](https://github.com/oclif/plugin-help/blob/7.0.12/src/commands/help.ts)_

## `apimatic mock serve`

Serve a mock of your API from stub files, for SDK tests to run against.

```
USAGE
  $ apimatic mock serve [-p 4010] [--host <value>] [-s <value>] [--token-ttl <value>] [--verbose] [-i <value>]
    [-k <value>]

FLAGS
  -i, --input=<value>      [default: ./] path to the parent directory containing the 'src' directory, which includes API
                           specifications and configuration files.
  -k, --auth-key=<value>   override current authentication state with an authentication key.
  -p, --port=4010          [default: 4010] port to serve the mock on; 0 picks a free port on localhost.
  -s, --stubs=<value>      [default: <input>/stubs] path to the directory containing the stub files.
      --host=<value>       [default: localhost] localhost or an IP address to listen on, which needs a port other than
                           0; 0.0.0.0 in a container.
      --token-ttl=<value>  seconds the OAuth2 tokens live for, sent as expires_in and refused 2 seconds past it; an
                           oauth2 stub's own expiresIn by default.
      --verbose            log every request that reached the stubs to stderr.

DESCRIPTION
  Serve a mock of your API from stub files, for SDK tests to run against.

  Answers exactly the requests its stub files describe. A request no stub describes is answered 418 with the difference
  from the closest stub, so a failing test explains itself. An 'oauth2' stub adds an authorization server on the same
  origin.

  A line holding 'MOCKSERVER_URL=<origin>' is printed once the mock listens; a test harness reads the origin from it.
  The requests the mock received are listed at '<origin>/__admin/requests', where DELETE clears them.

  A busy port is an error, never replaced by another one. Use only the fixed test credentials of the stubs with the
  mock: it echoes what a request presented.

  A stubs directory that is missing or empty is filled first, from the API specification in the 'src' directory of the
  input directory, which needs you to be logged in. Without an API specification there, nothing is generated.

EXAMPLES
  apimatic mock serve

  apimatic mock serve --stubs=./stubs --port=0

  apimatic mock serve --input="./"

  apimatic mock serve --host=0.0.0.0 --port=4010 --token-ttl=5 --verbose
```

_See code: [src/commands/mock/serve.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/mock/serve.ts)_

## `apimatic plugin generate`

Generate a context plugin for your SDKs.

```
USAGE
  $ apimatic plugin generate [-i <value>] [-d <value>] [-f] [-k <value>]

FLAGS
  -d, --destination=<value>  [default: <input>/plugin] path where the plugin will be generated.
  -f, --force                overwrite changes without asking for user consent.
  -i, --input=<value>        [default: ./] path to the parent directory containing the 'src' directory, which includes
                             API specifications and configuration files.
  -k, --auth-key=<value>     override current authentication state with an authentication key.

DESCRIPTION
  Generate a context plugin for your SDKs.

  Generate a context plugin that teaches an AI coding assistant how to use your SDKs. Requires an input directory
  containing a `src` directory with your API specification — `apimatic.json` is created if it is not there. It asks for
  the plugin's name on the first run, and for its languages only when `apimatic.json` records none (`sdk publish`
  records them). Later runs read both from `apimatic.json` without asking. It also asks once whether the plugin should
  ship your own MCP servers, which it reads from `src/plugin-resources/mcp/mcp.json`.

EXAMPLES
  apimatic plugin generate

  apimatic plugin generate --input="./" --destination="./plugin"
```

_See code: [src/commands/plugin/generate.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/plugin/generate.ts)_

## `apimatic plugin publish`

Print the git commands for publishing your context plugin to GitHub.

```
USAGE
  $ apimatic plugin publish [-i <value>] [-d <value>]

FLAGS
  -d, --destination=<value>  [default: <input>/plugin] path where the plugin was generated.
  -i, --input=<value>        [default: ./] path to the parent directory containing the 'src' directory, which includes
                             API specifications and configuration files.

DESCRIPTION
  Print the git commands for publishing your context plugin to GitHub.

  Print the commands that publish a generated context plugin to a GitHub repository. The commands are printed for you to
  run — this command never touches your repository.

EXAMPLES
  apimatic plugin publish

  apimatic plugin publish --input="./" --destination="./plugin"
```

_See code: [src/commands/plugin/publish.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/plugin/publish.ts)_

## `apimatic portal generate`

Generate a static API Documentation Portal.

```
USAGE
  $ apimatic portal generate [--zip] [--no-analytics] [-i <value>] [-d <value>] [-f] [-k <value>]

FLAGS
  -d, --destination=<value>  [default: <input>/portal] path where the portal will be generated.
  -f, --force                overwrite changes without asking for user consent.
  -i, --input=<value>        [default: ./] path to the parent directory containing the 'src' directory, which includes
                             API specifications and configuration files.
  -k, --auth-key=<value>     override current authentication state with an authentication key.
      --no-analytics         leave out the tags set in 'portal.insights.analytics', the feedback question on each page,
                             and each script in 'portal.scripts' whose category is 'analytics' or 'marketing', and send
                             no events to the scripts that stay.
      --zip                  write the generated portal as a .zip archive.

DESCRIPTION
  Generate a static API Documentation Portal.

  Builds a documentation portal from the OpenAPI documents and Markdown pages in your 'src' directory.

  Each OpenAPI document at the top of 'src/spec' gets a section of the API reference, and the SDKs are built from one of
  them. To build the SDKs from several, put each in a folder of its own and set 'MergeConfiguration.MergeApis' to true
  in an 'APIMATIC-META.json' beside the folders; each folder then gets a section.

  The portal is built on your machine and written as static files for any static host, served at its root or, when
  'portal.site.url' has a path such as 'https://example.com/docs', at that path. Configure it with 'src/apimatic.json',
  whose 'languages' block gives the portal a page for each SDK language (leave it out for a portal without SDKs), and
  whose 'plugin' block, or a 'pluginUrl' in its 'portal' block for a plugin hosted elsewhere, a page for the context
  plugin. A plugin of either kind needs the 'languages' block.

EXAMPLES
  apimatic portal generate

  apimatic portal generate --input=./ --destination=./portal

  apimatic portal generate --zip
```

_See code: [src/commands/portal/generate.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/portal/generate.ts)_

## `apimatic portal serve`

Preview your API Documentation Portal with live reload.

```
USAGE
  $ apimatic portal serve [-p 23513] [-o] [--no-analytics] [-i <value>] [-k <value>]

FLAGS
  -i, --input=<value>     [default: ./] path to the parent directory containing the 'src' directory, which includes API
                          specifications and configuration files.
  -k, --auth-key=<value>  override current authentication state with an authentication key.
  -o, --open              open the portal in the default browser.
  -p, --port=23513        [default: 23513] port to serve the portal on.
      --no-analytics      leave out the tags set in 'portal.insights.analytics', the feedback question on each page, and
                          each script in 'portal.scripts' whose category is 'analytics' or 'marketing', and send no
                          events to the scripts that stay.

DESCRIPTION
  Preview your API Documentation Portal with live reload.

  Serves the portal described by 'src/apimatic.json' from your machine, reloading the browser as you add, edit or remove
  the Markdown pages in 'src/content', reorder them in a 'nav.json', edit the documents in 'src/spec', change the
  'portal', 'languages' or 'plugin' block of 'apimatic.json', or edit a header or footer file it names.

  Adding a language or a 'plugin' block, creating or removing 'src/content', creating 'src/static', changing which
  documents are in 'src/spec' or which folders its 'APIMATIC-META.json' merges, or changing the path in
  'portal.site.url', needs the preview restarted.

  Nothing is written to disk; run 'apimatic portal generate' to produce the static files.

EXAMPLES
  apimatic portal serve

  apimatic portal serve --input=./ --port=23513 --open
```

_See code: [src/commands/portal/serve.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/portal/serve.ts)_

## `apimatic publishing profile list`

List all publishing profiles

```
USAGE
  $ apimatic publishing profile list

DESCRIPTION
  List all publishing profiles

  Display all publishing profiles associated with your account, including each profile's name, ID and enabled languages.

EXAMPLES
  apimatic publishing profile list
```

_See code: [src/commands/publishing/profile/list.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/publishing/profile/list.ts)_

## `apimatic quickstart`

Create your API Documentation Portal, SDKs and Context Plugins.

```
USAGE
  $ apimatic quickstart

DESCRIPTION
  Create your API Documentation Portal, SDKs and Context Plugins.

  Point the CLI at your API specification and it builds a documentation portal, SDKs, and a context plugin that teaches
  an AI coding assistant to use them.

EXAMPLES
  apimatic quickstart
```

_See code: [src/commands/quickstart.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/quickstart.ts)_

## `apimatic sdk generate`

Generate an SDK for your API

```
USAGE
  $ apimatic sdk generate -l csharp|java|php|python|ruby|typescript|go [-d <value>] [--stability stable|beta]
    [--include-tests] [--git-init] [-i <value>] [-f] [-k <value>]

FLAGS
  -d, --destination=<value>  [default: <input>/sdk/<language>] directory the SDK is generated into
  -f, --force                Never ask. Conflicts are resolved using the generator's changes, and an SDK that can't be
                             merged is replaced, with a warning.
  -i, --input=<value>        [default: ./] path to the parent directory containing the 'src' directory, which includes
                             API specifications and configuration files.
  -k, --auth-key=<value>     override current authentication state with an authentication key.
  -l, --language=<option>    (required) Programming language for SDK generation
                             <options: csharp|java|php|python|ruby|typescript|go>
      --git-init             Track the SDK directory with its own git repository so your customizations survive
                             regeneration.
      --include-tests        Also generate the SDK's tests project. Available for C# only. Without it, tests generated
                             earlier are removed.
      --stability=<option>   Stability level of the generated SDK. Defaults to the level the language offers.
                             <options: stable|beta>

DESCRIPTION
  Generate an SDK for your API

  Generate a Software Development Kit (SDK) from an API specification.
  C#, TypeScript, Python and Java are available; Ruby, Go and PHP are coming soon.
  To keep your changes to the generated SDK when you regenerate it, install Git 2.38 or later and make the SDK directory
  its own Git repository (--git-init does this for you).

EXAMPLES
  apimatic sdk generate --language=typescript

  apimatic sdk generate --language=csharp --input=./

  apimatic sdk generate --language=csharp --include-tests

  apimatic sdk generate --language=python --destination=./my-python-sdk
```

_See code: [src/commands/sdk/generate.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/sdk/generate.ts)_

## `apimatic sdk publish`

Generate and publish an SDK to a package registry and/or source repository

```
USAGE
  $ apimatic sdk publish [-p <value>] [-v <value>] [-d <value>] [-l csharp|java|php|python|ruby|typescript|go]
    [-f] [-i <value>] [--publish-type package|sourcecode...] [--dry-run] [--stability stable|beta] [--include-tests]
    [--git-init]

FLAGS
  -d, --destination=<value>       [default: <input>/sdk/<language>] path where the sdk will be generated.
  -f, --force                     Never ask. Conflicts are resolved using the generator's changes, and an SDK that can't
                                  be merged is replaced, with a warning.
  -i, --input=<value>             [default: ./] path to the parent directory containing the 'src' directory, which
                                  includes API specifications and configuration files.
  -l, --language=<option>         Language of the SDK to generate and publish.
                                  <options: csharp|java|php|python|ruby|typescript|go>
  -p, --profile-id=<value>        Id of the publishing profile to use.
  -v, --version=<value>           Semantic version of the SDK to publish (e.g. 1.0.0).
      --dry-run                   Generate the SDK locally for review without publishing.
      --git-init                  In guided mode, make the SDK directory a git repository when it isn't one of its own,
                                  so your changes to the SDK are kept. With flags, sdk publish always does this.
      --include-tests             Also generate the SDK's tests project. Available for C# only. Without it, tests
                                  generated earlier are removed.
      --publish-type=<option>...  One or more publishing targets: 'package' for a package registry, 'sourcecode' for a
                                  git repository.
                                  <options: package|sourcecode>
      --stability=<option>        Stability level of the generated SDK. Defaults to the level the language offers.
                                  <options: stable|beta>

DESCRIPTION
  Generate and publish an SDK to a package registry and/or source repository

  Generate and publish an SDK using a publishing profile configured in the APIMatic App. Requires an input directory
  containing the API specification. Run it with no flags, or with only --git-init, for guided mode, or pass flags for
  CI/CD. When you pass flags, --profile-id, --language, --version, and --publish-type are required.
  Your changes to the SDK are merged before it is published, as sdk generate does with git 2.38 or later: with flags,
  always; in guided mode, add --git-init. Nothing is published while conflicts are left to resolve.

EXAMPLES
  apimatic sdk publish

  apimatic sdk publish --profile-id=a1b2c3d4e5f6a1b2c3d4e5f6 --language=typescript --version=1.0.0 --publish-type=package --publish-type=sourcecode

  apimatic sdk publish --profile-id=b2c3d4e5f6a1b2c3d4e5f6a1 --language=csharp --version=2.0.0 --publish-type=sourcecode --include-tests

  apimatic sdk publish --profile-id=c3d4e5f6a1b2c3d4e5f6a1b2 --language=python --version=1.0.0 --publish-type=package --dry-run
```

_See code: [src/commands/sdk/publish.ts](https://github.com/apimatic/apimatic-cli/blob/dev/src/commands/sdk/publish.ts)_
<!-- commandsstop -->
