# Header and prose consumers

These tools use the published packages by default. The candidate requires matched AEON TypeScript builds. Setting a grammar target selects the reader independently of a document's mode declaration.

## Source adapters

JSON, YAML, XML, TOML and ALOG expose the same opt-in AEON output option. Pass the matching canonical module to the existing source conversion function.

```js
import * as canonical from '@altopelago/aeon-canonical';
import { jsonToAeon } from './converters/format-adapters/json-core/src/index.js';
const text = jsonToAeon('{"note":"A"}', { aeonTarget: 'header-prose', canonical });
```

The renderer generates a transport header with a symbolic mode, profile, optional source provenance and version `^1.0`. `includeHeader: false` keeps the output body-only. A source string remains an ordinary string. The body-record entry point `aesToAeon` can also receive established `ProseLiteral` records. It rejects a supplied header plane, invalid records, explicit unsorted output, or annotations that cannot be reconstructed. Use the matching AEON document APIs for existing authored documents. The adapter Telex writers and CLI remain on their existing contract.

## Editors and web

[AEON Studio](../web/ide/README.md) uses the built local compiler and highlighter
with `npm run dev:local --prefix web/ide`. The local mode supports header and
prose hints, completions, an outline and live compiler diagnostics.

Set `aeon.grammarTarget` to `header-prose` and reload VS Code to request candidate diagnostics. The extension stops a server that fails to acknowledge the target. Completion is limited to GP convention namespace labels. Historical code actions, hover and general completion are unavailable for this target. The VS Code and Pulsar TextMate grammars and Sublime syntax color the header prefix and prose opener. Lexical scopes do not certify a header's placement. Neovim, Tree-sitter and Quick Look remain unqualified for this candidate.

With a matching highlight package, `<aeon-code-block aeon-target="header-prose">` passes the selected target to the highlighter and copies its source without trimming boundary whitespace.

## Verification

Set `AEON_ROOT` to the AEON checkout with built TypeScript packages and language server. Install the locked adapter and editor test dependencies as described in the root README. Keep the published sibling mapping selected separately for the historical tests.

```sh
npm run test:adapters
npm run test:editor-properties
npm run test:vscode:grammar
node ide/vscode/aeon/scripts/bundle-server.mjs "$AEON_ROOT/implementations/typescript"
node --test ide/vscode/aeon/test/bundle.test.mjs ide/vscode/aeon/test/header-prose-smoke.mjs
```

The smoke starts the bundled server, negotiates the candidate and checks diagnostics before and after an edit that violates a strict claim.
