# AEON Tooling Workspace

See [release integration](RELEASING.md) for beta/RC/stable acceptance.

This repository is the maintained tooling workspace for AEON.

For opt-in candidate builds, see [Header and prose consumers](docs/header-prose.md).

It groups tooling by product and integration surface:

- `ide/`: editor and desktop integrations for VS Code, Neovim, Pulsar, Sublime Text, and macOS Quick Look.
- `grammar/`: shared grammar/parser assets, including `tree-sitter-aeon`.
- `converters/`: document and format translation tools.
- `tools/aes-cast/`: policy-driven casting of portable AES values and datatypes.
- `tools/projected-aeon/`: deterministic AEON representations under explicit projection contracts.
- [`web/ide/`](web/ide/README.md) runs AEON Studio, a browser editor with compiler diagnostics, completions and a document outline.
- `web/highlighter/`: browser/web syntax highlighting components.
- `language-spec/`
- `scripts/`

Tooling in this tree should not silently depend on AEON implementation code being housed in the same repository unless that local-development workflow is documented explicitly.

The [AES interchange audit](docs/aes-interchange-audit.md) records which tooling
surfaces are true portable-data boundaries and which use same-process
implementation objects or tool-specific JSON.

The [property-selector host guide](docs/property-selector-support.md) records
the current editor grammar subset, compiler-backed LSP literal handling and
intentional native-event schema denial. Property parsing does not establish
full editor presentation, evaluation or installed-artifact acceptance.

## Published stable integration

The browser highlighter and lexer use published AEON `0.21.0` packages.
The ALOG compiler and Projected AEON use published `0.21.0` packages.
Run `npm ci --ignore-scripts` at the root and
`npm run install:adapters` for the separate adapter graphs. See
[release integration](RELEASING.md#published-stable-registry-inputs) for the package
origins and verification scope.

## Validation

The [AEON 0.21.0 compatibility workflow](.github/workflows/aeon-compatibility.yml)
runs the Projected AEON and format-adapter suites on pull requests to
`main`, pushes to `main`, and manual runs. It replays the checked-in ASP
Telex fixture, checks cycle and fixed-list forward-reference errors, and
compares body-only Telex with provenance enabled and disabled. Any skip
fails the job.

To run the job locally, put Tooling and the AES, SANSA, and Aeonite CTS
checkouts from the workflow side by side in a disposable workspace. Then
run `bash aeon-tooling/scripts/ci/aeon-compatibility/run.sh` with Node.js
24.22.2. The runner installs the locked npm packages and prepares the
sibling AEON package layout. The locked Core fixture and current sibling builds use the canonical
mapping unless you explicitly set `AEON_CORE_TELEX_HEADER_MAPPING_REVISION`.

```sh
npm run test
```

The root test command covers the dependency-light browser code block tests and the `md-to-and`
converter tests, plus format adapters (install their dependencies first with
`npm run install:adapters`). Editor and grammar integrations keep their own focused commands:

- `npm run test:vscode:grammar`
- `npm run test:tree-sitter`

The VS Code integration is a standalone pnpm package. Before running its grammar
tests in a fresh checkout, install its local dependencies:

```sh
npm run install:vscode
npm run test:vscode:grammar
```

Package the VS Code extension with the same hoisted install layout so `vsce`
can inspect runtime dependencies:

```sh
npm run install:vscode
npm run package:vscode
```

## macOS Quick Look

For macOS Finder preview support with official syntax highlighting for `.aeon` and `.and` files:

```sh
npm run install:quicklook
```

This compiles and registers `AEON QuickLook.app` with Launch Services and Quick Look. Once installed, pressing Spacebar on any `.aeon` or `.and` file in Finder displays a syntax-highlighted preview.

To uninstall:

```sh
npm run uninstall:quicklook
```

## Converters

- `converters/format-adapters/`: JSON, TOML, XML, ALOG v1 and experimental YAML to AES/Telex/AEON; see the [proposal and migration guide](docs/format-adapters.md). Run `npm run install:adapters` before the first test run.
- `converters/md-to-and/`: Markdown to canonical standalone `&ND` converter (CLI + library).

The unpublished [child identity tooling candidate](docs/child-identity-tooling.md)
records editor/highlighter support, the constrained-reference boundary and
explicit candidate server bundling.

## Format adapter playground

Run `npm run playground:adapters` for the local two-pane format converter, including
AEON to JSON and reverse conversions. See [playground setup](converters/format-adapters/playground/README.md)
for the local compiler requirement and supported export profiles.

Run `npm run examples:adapters` for [AES → AEOS → SANSA examples](converters/format-adapters/examples/validate-and-query/README.md)
covering every adapter, schema validation failures and typed query results.

The [format support matrix](docs/format-adapter-support.md) records language
features, reverse-export restrictions and the XML CDATA preservation contract.

## AES casting

Use the [AES Casting Tool](tools/aes-cast/README.md) to apply explicit
scalar conversions and datatype edits to complete AES. It provides a
library and a Telex command-line interface for the same policies.

## Projected AEON

The [Projected AEON pilot](tools/projected-aeon/README.md) provides a JavaScript
library and the `aeon-project` CLI for reference-safe ordering, minimisation,
line normalization and document mode conversion.
