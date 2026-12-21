# AES Casting Tool

Apply a policy to complete, body-only portable AES (`aes.complete.v1`). The
standalone CLI reads and emits Telex using the published AEON AES codec
(0.20.0). The library
also works directly with portable AES event records admitted by that
codec. An adapter, AEOS validator, or serializer can run before or after
casting as needed.

From the `aeon-tooling` root, install with Node.js 20 or newer.

```sh
npm ci --ignore-scripts --prefix tools/aes-cast
npm test --prefix tools/aes-cast
```

## Cast invoice prices

Run the JSON import, casting and AEOS validation example from the repository
root.

```sh
npm run example:invoice --prefix tools/aes-cast
```

The [JSON adapter](../../converters/format-adapters/json-core/README.md) reads
[invoice.json](examples/invoice.json) into portable AES. The
[inbound policy](examples/invoice-inbound.json) casts each price from an
untyped string to a base-10 radix value with the `decimal` datatype. AEOS
validates the resulting events against [invoice.aeos](examples/invoice.aeos),
which requires each matched price to be an unsigned decimal. The example
prints the first price before and after casting, followed by the validation
result. [Example source](examples/validate-invoice.mjs)

The example passes the portable AES records directly to AEOS through
`validateTelexRecords`. Change the second price to `"-25.10"` to see AEOS
reject the value after a successful cast.

The same policy also works with the CLI and Telex.

```sh
node converters/format-adapters/json-core/bin/json-aes.js tools/aes-cast/examples/invoice.json |
  node tools/aes-cast/bin/aes-cast.js tools/aes-cast/examples/invoice-inbound.json > invoice.telex.aes
```

The price event now carries `RadixLiteral`, value `"125.40"` and the `decimal`
datatype. To prepare an untyped string for the strict JSON exporter, save
this outbound policy as `outbound.json`.

```json
{
  "rules": [
    {
      "selector": "$.invoice.lines.*.price",
      "fromKind": "RadixLiteral",
      "fromDatatype": "decimal",
      "conversion": "decimal-to-text",
      "toDatatype": null
    }
  ]
}
```

```sh
node tools/aes-cast/bin/aes-cast.js outbound.json invoice.telex.aes > export.telex.aes
```

## Policy behaviour

- A selector starts at `$` and uses SANSA members, exact indexes, and direct
  child wildcards (`.*`). Each concrete step must exist on every matched
  branch. Exact indexes follow the SANSA v1 ceiling of 999,999. A wildcard
  expands the indexes present in the AES stream. An existing empty container
  contributes zero matches. Attributes are outside the selector domain.
  Containers, references and separators are outside the casting operand domain.
- `fromKind` is required. Omit `fromDatatype` to accept any declaration, use
  `null` to require an undeclared datatype, or give the full portable
  descriptor, such as `record<string>["v1"]`. A descriptor guard compares
  the base name, generics and clarifiers.
- Omit `toDatatype` to retain the declaration. Use `null` to clear it or a
  descriptor string to replace it. A datatype-only edit leaves the value
  payload and kind intact. AEOS can evaluate the new semantic claim.
- `text-to-decimal` accepts exact text with integral digits, an optional
  sign and an optional fractional part containing at least one digit.
  Its output requires a base-10 radix declaration such as `decimal` or
  `radix[10]`. `decimal-to-text` takes the same payload form from an explicitly
  declared base-10 `RadixLiteral`. Both carry the admitted payload verbatim,
  preserving precision and represented scale.
- Rules select from the input and overlapping selections fail. A failed
  policy, input, selection, conversion or output validation produces a
  diagnostic before the CLI emits Telex.

Casting preserves event order, paths, topology, identities, and unselected
records, including attributes and references. Changed records omit `origin`
and `span` because the original bytes describe the input. Untouched records
retain their source evidence. Keep the input if you need the original spans.

## Library

```js
import { castAes, castTelex } from './tools/aes-cast/src/index.js';

const derivedRecords = castAes(records, policy);
const derivedTelex = castTelex(telexText, policy);
```

Pass a policy object and an array of body event objects or a Telex string.
`castAes` and `castTelex` reject document-header records and document
projections. A quoted body key such as `"aeon:mode"` remains an ordinary
`path=$.["aeon:mode"]` binding and can be cast like any other body key.
An optional third argument with `limits` overrides the AES codec defaults.
Byte and line limits apply to Telex input and output.
Treat event objects as read-only. The returned event array shares unchanged
records with its input. Failures throw `AesCastError` with a `code` and
context such as the one-based `rule` number and `path`. The CLI writes the
diagnostic as JSON on stderr and exits with a nonzero status.
