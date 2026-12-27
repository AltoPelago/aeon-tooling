# Source format adapters

The `aeon:header` examples describe the default output. See the [opt-in source adapters](../../docs/header-prose.md#source-adapters) for `aeonTarget: "header-prose"` and its reader requirements.

JSON, TOML, XML, ALOG v1 and experimental YAML adapters producing portable
`aes.events.v1`, Telex and AEON. See the [implementation proposal](../../docs/format-adapters.md)
for migration and mapping decisions. The [feature support matrix](../../docs/format-adapter-support.md)
documents import/export coverage and limitations for every format.

```sh
# From the aeon-tooling repository root
npm run install:adapters
npm run test:adapters
node converters/format-adapters/json-core/bin/json-aes.js --aeon input.json
node converters/format-adapters/alog-core/bin/alog-aes.js --aeon input.alog
node converters/format-adapters/yaml-core/bin/yaml-aes.js --records input.yaml
```

Each package exports `FORMATToAes`, `FORMATToTelex` and `FORMATToAeon` with a
lowercase format prefix. AES and Telex exports carry the document body. Use
`jsonToDocument`, `tomlToDocument`, `xmlToDocument` or `alogToDocument` for the
body records, effective mapping and provenance together. YAML supplies those
fields through `yamlToAesWithAnnotations`, which also preserves custom scalar
tags. ALOG also exports `alogToAesStream` for pull-driven UTF-8 byte input.
Packages share modules within this tree.

AEON output records the source and effective mapping in `aeon:header.provenance`,
along with the source version where defined.

```aeon
aeon:header = {
  encoding = "utf-8"
  mode = "transport"
  profile = "core"
  provenance = {
    mapping = |native|
    source = |TOML|
    version = "1.0"
  }
  version = "1.0"
}
name = "Alice"
```

JSON objects, TOML root tables and YAML mappings produce top-level AEON bindings
by default. Pass `{ mapping: 'root' }` or `--root` to put the whole input under
`""`. JSON and YAML sequences and scalars use that binding automatically.
ALOG keeps its list of records under `""`. XML keeps its
[ordered `xml` node](xml-core/README.md) and optional separate declaration.
Use `sourceMetadata: false` to omit adapter provenance.

## Validate and query imported data

Run `npm run examples:adapters` for examples importing JSON, TOML, XML, ALOG and
YAML into AES, validating with AEOS, and querying the validated records with
SANSA. Each includes expected results and an invalid variant. See the
[runnable pipeline examples](examples/validate-and-query/README.md) for setup,
schemas and format-specific addressing.
The playground's **Validate & query** workspace also provides these examples,
an AES/Telex viewer, editable schemas and queries, and validation diagnostics.

The [original architecture investigation](source-format-adapters.md) is retained
as historical context; current behavior is documented by the proposal above.

## Local playground

Run `npm run playground:adapters` from the tooling repository root to open the
[local playground](http://127.0.0.1:4317). Choose input/output formats or swap
directions, including AEON to JSON. Lossless mode is the default; lossy mode
turns unsupported scalar values into strings and reports the affected paths. See [setup and conversion limits](playground/README.md)
for the local compiler requirements and reverse export profiles.
