# Format adapter implementation guide

See [Source format adapters](../converters/format-adapters/source-format-adapters.md)
for an overview of all five adapters and the [feature support matrix](format-adapter-support.md)
for import and export restrictions.

## Root and source metadata

JSON objects, TOML root tables and YAML mappings default to native mapping.
Their named members sit directly under `$`. JSON arrays and scalars, YAML
sequences and scalars, and ALOG record lists use an ordinary empty key.
Pass `{ mapping: 'root' }` or `--root` to wrap a JSON object, TOML table or YAML
mapping explicitly. Empty source keys remain ordinary members.

XML uses a named `xml` node with ordered content and a separate `"?xml"` node
for the optional declaration. XML accepts `rootName` or `--root <name>` to
rename its wrapper. XML element attributes stay on their respective elements,
including an authored `source` attribute.
[XML adapter mapping](../converters/format-adapters/xml-core/README.md)

AEON output records the source format, version where defined, and effective
mapping in `aeon:header.provenance`. Set `sourceMetadata: false` to omit adapter
provenance. Adapter AES and Telex output carries body records and has no event
at `$`. Data paths and events count toward adapter limits. Lossless exports of
a sole empty-key binding need its native or wrapped root mapping when provenance
is absent.

## ALOG v1 records and streaming

`alog-core` implements standalone `&LOG v1`, ordinary AEON scalar fields,
comma separation, physical LF or CRLF records, ordinary comments, duplicate
records and varying field counts. Final finite EOF may complete a record.
Lone CR, missing/trailing fields, containers, assignments, multiline/backtick
text, semantic comments and explicit scalar annotations are rejected.
`requireHeader: false` is an explicit external-version-context option.

The parser delegates scalar validation and portable projection to AEON Core
as pinned in [alog-core](../converters/format-adapters/alog-core/package.json). The adapter emits empty wrapper keys
directly as portable AES. The broader format adapter integration checks use
built sibling repositories as described in the setup instructions.

`alogToAes` validates the entire finite input before returning. `alogToAesStream`
accepts a byte iterable and yields bounded event batches under backpressure.
It buffers the pending physical line, lexical state, counters and current record;
it does not retain previous records. UTF-8 and CRLF can cross chunks. Each record
validates in full before any of its assignments are yielded. A temporary chunk
boundary does not commit a pending line. Clean completion is iterator `done`,
parse/input failure throws, and cancellation is iterator `return`. Earlier output
is provisional until clean completion. Record boundaries may cross output batches.
Consumers retaining a valid prefix after failure must choose that policy explicitly.

Limits cover total input bytes, physical line bytes, records, fields, events and
batch events. Producers should supply bounded input chunks. Infinity is allowed
for cumulative limits, but output batches must remain finite. Cancellation does
not produce successful finalization. Recovery and a source-format writer are
outside this converter implementation.

## Experimental YAML profile

`yaml-core` uses the `yaml` v2 document AST with YAML 1.2 Core schema resolution.
AEON output records `source = |YAML|`, `version = "1.2"` and the effective
mapping in `aeon:header.provenance`. Set `sourceMetadata: false` to omit that
entry. Provenance uses no body event, key, string or path budget. An empty-key
root wrapper is a body binding, and generated tag annotations count toward the
event limit. The adapter accepts
one document containing mappings with string keys, sequences and ordinary scalars,
including block text and any root kind. Empty documents map to null. Quoted values
stay strings; `yes` and date-shaped text stay strings. Integer and decimal lexemes
are adapted without passing through JavaScript Number serialization.

Custom scalar tags become decoded strings plus path-targeted semantic comments
using the adapter convention `yaml.tag("resolved identity")`. No datatype mapping
or custom constructor is involved. YAML namespace directives resolve before the
identity is recorded; names outside AEON type syntax remain annotation text.
`yamlToAesWithAnnotations` returns `{ records, annotations, mapping, provenance }`; `yamlToAeon` renders
both. AES/Telex-only APIs reject tagged input rather than silently losing tags.
Canonical AEON discards comments, so preserve the side channel separately when
canonicalizing. The [YAML adapter guide](../converters/format-adapters/yaml-core/README.md#custom-scalar-tags-as-semantic-comments)
documents value preservation, namespaces, mode requirements and CLI output.

Reject anchors/aliases, standard explicit tags, tagged collections/keys, merge
keys, complex/non-string keys, duplicates, multiple documents, YAML 1.1 directives
and untagged nonfinite floats. These are declared profile limits, never silent
expansion or coercion. Ordinary source comments, styles,
whitespace and numeric spelling are not preserved.

Sources: [YAML parser document API](https://eemeli.org/yaml/#documents),
[YAML 1.2.2 specification](https://yaml.org/spec/1.2.2/).

## XML CDATA preservation

XML import now preserves each CDATA section as a separate StringLiteral child
with the adapter-specific `cdata` datatype. Canonical AEON renders its anonymous
`:cdata = "..."` head, and XML export restores CDATA delimiters. This supersedes
the historical semantic-only mapping. `preserveCdata: false` / `--semantic-cdata`
retains the former coalesced-text behavior explicitly. See the
[CDATA contract](format-adapter-support.md#cdata-representation-and-whitespace)
for whitespace, delimiter escaping and compatibility limits.

## TOML 1.0 radix and integer range

TOML imports declare `source = |TOML|` and `version = "1.0"` in
`aeon:header.provenance` for the TOML 1.0.0 syntax target.
Import/export enforce signed 64-bit integer bounds using exact arithmetic.
Explicit unsigned AEON integer radix bases 2/8/16 export losslessly as TOML
binary/octal/hex values. Hex import normalizes to the uppercase AEON radix
alphabet. See the [support inventory](format-adapter-support.md#toml) for the
remaining restrictions and lossy overflow behavior.
