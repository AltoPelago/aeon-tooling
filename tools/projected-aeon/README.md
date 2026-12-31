# Projected AEON

Projected AEON is an optional JavaScript library and command-line tool for the
draft v1 projection contract. The default projection delegates to Canonical
AEON 0.21.0 and produces its exact bytes. Projection v1 explicitly selects the
legacy grammar when using newer Core and Canonical builds. Its trimtick values
remain strings and its source headers use the historical spelling.

## Run the CLI

Run these commands from the repository root with Node.js 20 or later.

```sh
npm ci --ignore-scripts --prefix tools/projected-aeon
node tools/projected-aeon/bin/aeon-project.js --ordered --minimised input.aeon
node tools/projected-aeon/bin/aeon-project.js --from telex --line-normalised input.telex.aes
# For a document stream with headers, add --header-mapping-revision with the
# trusted canonical v1 mapping SHA (see below).
node tools/projected-aeon/bin/aeon-project.js --target-mode strict --lossy input.aeon
npm run test:projected-aeon
```

The package exposes the `aeon-project` executable. It reads stdin when the
path is omitted or set to `-`. It writes UTF-8 AEON to stdout and structured
diagnostics to stderr. The input format defaults to AEON source.

## Use the library

```js
import {
  encodeProjectionContract,
  projectAeon,
} from './tools/projected-aeon/src/index.js';

const contract = { version: 1, ordered: true, line_normalised: true };
const text = projectAeon('message = "Hello\\r\\nWorld"', contract);
const contractId = encodeProjectionContract(contract);
```

- `projectAeon(source, contract)` reads AEON source.
- `projectAes(records, contract, inputContext)` reads complete portable AES record objects
  using the canonical v1 header mapping (`header=$.mode`, for example).
- `projectTelex(source, contract, inputContext)` reads complete Telex, including the
  `aeon.document.v1` header projection under that mapping.
- `normalizeProjectionContract(contract)` resolves and validates the contract.
- `encodeProjectionContract(contract)` returns the fixed-order JSON identity
  with every default resolved.

All three entry points return an AEON string. Portable inputs are validated
under the complete AES profile, which requires reference targets in the body
plane, then checked against Core after reconstruction. The comparison includes addresses,
datatypes, identities and values, with `origin` and `span` treated as
provenance belonging to the original artifact. When a contract cannot be
satisfied, the library throws a `ProjectionError` with a code and the option or
AES path where available.

For header-bearing portable input, `inputContext` must contain
`inputMappingRevision: '08397dcbd5a77ab3357906befac4757b9c07496e'`,
supplied from a trusted source outside the Telex document. The CLI accepts the
same value through `--header-mapping-revision`. Body-only input needs no mapping
revision. A missing, proposal or legacy revision fails before projection. An old synthetic
address cannot be identified from its text alone because it can also name a
literal header member under the canonical mapping.

AEON 0.21.0 requires source clones and pointers to target an earlier body
binding. If `~["aeon:version"]` previously read a header field, replace the
reference with an explicit value or add a prior body binding. Use explicit
values for header fields that previously contained references. Complete AES
and Telex document projections continue to carry header records separately
from body records. A quoted body key such as `"aeon:mode"` remains
`path=$.["aeon:mode"]`; the unquoted shorthand `aeon:mode` and the `mode`
member of `aeon:header` both produce `header=$.mode`.

Complete portable records can place a reference before its target. When this
prevents source reconstruction, the projector visits sibling bindings in input
order and emits their prerequisites first. Already valid source order is
retained before applying the requested projection options. Sequence positions
are fixed. A cycle or a sequence that requires an impossible source order
returns `PROJECT_UNREPRESENTABLE`.

## Draft v1 contract

| Option | Default | Behavior |
| --- | --- | --- |
| `version` | `1` | Selects the draft v1 contract. Unknown fields and versions are errors. |
| `ordered` | `false` | Uses Canonical AEON's reference-safe key ordering when enabled. Sequence positions are preserved. |
| `minimised` | `false` | Removes indentation and assignment and comma padding while preserving significant line breaks and literal content. |
| `line_normalised` | `false` | Converts each decoded CRLF or standalone CR to one LF in string values. |
| `target_mode` | `null` | Retains document mode by default. Accepts `transport`, `custom` or `strict`. |
| `lossy` | `false` | Discards custom datatype claims. |

The all-default projection inherits Canonical AEON's reference-safe order.
When minimisation, newline normalization, a mode target or lossy conversion is
selected, `ordered: false` preserves authored member order. Headerless sources
receive Canonical AEON's default header.

Line normalization applies to decoded regular, backtick and trimtick string
values, including strings in headers and attributes. Keys, identities,
symbols, separators, SANSA paths and datatype clarifiers retain their content.
A trimtick that cannot retain its normalized value can use an ordinary string
when its datatype claims permit it. A reserved trimtick claim requires a
representable trimtick or produces an error.

Transport and custom projections retain custom datatype claims unless
`lossy` is enabled. A strict target rejects custom claims, including nested
generic arguments. Lossy conversion keeps a reserved outer datatype and its
clarifiers when it drops that datatype's generic list. Where Core requires a
datatype, custom and strict mode infer a reserved type from the value. For
references, inference uses the target value and the projection retains the
reference expression. Intrinsic node tags continue to identify their own
bindings.

## Integrity and conformance

The draft contract identity is fixed-order JSON. An integrity convention must
define its own domain separation and unambiguous framing of the authenticated
contract and projected bytes. A hash or signature over a lossy projection
applies to the projected equivalence class.

The pilot uses the pinned JavaScript toolchain and a dedicated local
conformance suite. Normative contract encoding, integrity adapters, native
AES and BAEON inputs, and cross-runtime CTS qualification remain open.
