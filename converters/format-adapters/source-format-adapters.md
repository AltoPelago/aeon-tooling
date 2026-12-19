# Source format adapters

Five adapters import source documents into portable AES records
(`aes.events.v1`), Telex or AEON text. The table shows where to find the
imported values and which source features affect conversion. Follow a format
link for its [full import and export coverage](../../docs/format-adapter-support.md).

| Adapter | Default mapping | Supported values and limits |
| --- | --- | --- |
| [JSON](../../docs/format-adapter-support.md#json) | Object members become top-level bindings. Arrays and scalars use `$.[""]`. | Preserves empty keys and exact numeric values. Rejects duplicate decoded keys, lone surrogates, comments and trailing commas. |
| [TOML 1.0](../../docs/format-adapter-support.md#toml) | Assembles dotted keys, tables and arrays of tables before emitting top-level bindings. | Preserves temporal values, radix integers and special floats. Enforces signed 64-bit integer bounds and rejects table redefinitions. |
| [YAML 1.2](../../docs/format-adapter-support.md#yaml) (experimental) | Mapping entries become top-level bindings. Sequences and scalars use `$.[""]`. An empty document maps to null. | Uses Core schema resolution for one document with string keys. Rejects anchors, aliases, merge keys and nonfinite floats. Custom scalar tags require annotation-aware output. |
| [XML 1.0](../../docs/format-adapter-support.md#xml) | An ordered `$.xml` node holds the document content. The optional declaration is a separate `"?xml"` node. | Preserves mixed content, repeated elements, string attributes, comments, processing instructions and CDATA boundaries. Keeps namespace prefixes without resolving them. Rejects DTDs and declared entities. |
| [ALOG](alog-core/README.md) (provisional `&LOG v1`) | The empty key holds a list of records. Each record is an ordered list of AEON scalars. | Allows duplicate records and varying field counts. Rejects empty fields, containers and multiline values. Supports finite input and streaming. |

There is no CSV adapter. ALOG requires an explicit version context and parses
each field as an AEON scalar.

## Finding imported values

A JSON object such as `{"name":"Ada"}` puts the string at `$.name`. The same
object inside a top-level array, `[{"name":"Ada"}]`, puts it at
`$.[""][0].name`. The empty string is an ordinary key. To put an entire JSON
object, TOML table or YAML mapping under that key, use `{ mapping: 'root' }`
or the CLI flag `--root`. For XML, `--root <name>` renames the wrapper node.

Try both JSON inputs from the repository root. The `--records` output shows
the path and kind of each assignment.

```sh
printf '%s' '{"name":"Ada"}' | node converters/format-adapters/json-core/bin/json-aes.js --records
printf '%s' '[{"name":"Ada"}]' | node converters/format-adapters/json-core/bin/json-aes.js --records
```

## Choosing an output

- **AES and Telex** carry the document body. Each package exports functions
  with its format prefix, such as `jsonToAes` and `jsonToTelex`.
- **AEON text** includes the source, version where defined and effective
  mapping in `aeon:header.provenance` by default. Use `jsonToAeon` for text
  or `jsonToDocument` for records, mapping and provenance together. Retain
  the mapping to distinguish a wrapped root from an object with one empty key.
- **Tagged YAML** requires `yamlToAeon` or `yamlToAesWithAnnotations`.
  The adapter preserves custom scalar tags as [semantic comments](yaml-core/README.md#custom-scalar-tags-as-semantic-comments).
  Body-only conversion rejects tagged input.
- **Streaming ALOG** uses [`alogToAesStream`](../../docs/format-adapters.md#alog-v1-records-and-streaming).
  Each record validates before emission. Earlier batches remain provisional
  until the iterator finishes successfully.

## Reverse conversion and validation

The [local playground](playground/README.md) exports to all five formats.
Lossless mode preserves supported values, though formatting can change.
Lossy mode converts unsupported scalars to strings and reports their paths.
Unsupported structures still fail. Reverse exporters live in the playground
service and are separate from the import libraries.

Run `npm run install:adapters` and `npm run test:adapters` from the repository
root. The [validation and query examples](examples/validate-and-query/README.md)
show how to validate each format with AEOS and query the result with SANSA.
