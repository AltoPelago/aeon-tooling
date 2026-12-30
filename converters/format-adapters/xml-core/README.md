# XML adapter

The `aeon:header` examples describe the default output. See the [opt-in source adapters](../../../docs/header-prose.md#source-adapters) for `aeonTarget: "header-prose"` and its reader requirements.

`@altopelago/xml-core` imports XML 1.0 strings as tagged AEON nodes, portable AES
records and canonical `telex.aes=1`. A document always has an `xml` wrapper with
ordered children. The optional declaration is a separate `"?xml"` root node.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<?application mode="debug"?>
<person source="publisher"><name>Alice</name></person>
<?application done?>
```

```aeon
<"?xml"@{encoding = "UTF-8", version = "1.0"}>
<xml@{source = |XML|}(
  <"?application"("mode=\"debug\"")>,
  <person@{source = "publisher"}(<name("Alice")>)>,
  <"?application"("done")>
)>
```

| XML construct | AEON and portable AES |
| --- | --- |
| Document | Named `NodeLiteral` at `$.xml`, with one element and any surrounding comments and processing instructions as indexed children. |
| Declaration | Named `NodeLiteral` at `$.["?xml"]` with string attributes `version`, `encoding`, and `standalone` as authored. XML export places it first regardless of AEON binding order. |
| Element | `NodeLiteral` with its XML name in `tag`. Attributes and indexed children are directly below the node path. |
| Processing instruction | Indexed node tagged `?` followed by the XML target, with one string child for non-empty data. Target names may repeat before, after or inside the document element. |
| Comment | Indexed node tagged `!--`, with one string child. Empty comments retain an empty string. |
| Character data and CDATA | Ordered strings, with a `:cdata` datatype for each CDATA section by default. |

In the example, the person is at `$.xml[1]`, its `source` attribute is at
`$.xml[1].@.source`, and Alice is at `$.xml[1][0][0]`. A tag-aware SANSA
namespace, such as the AEON SDK namespace, can find the processing instructions
with `$.xml.*&tag("?application")` regardless of their indices. Repeated
elements remain separate indexed children.

Processing instruction data stays opaque. The adapter removes the XML whitespace
separator before the data and normalizes physical line endings. Element and
attribute names retain their qualified spelling. The adapter uses XML 1.0
character, comment and declaration rules and accepts predefined and numeric
character references. DTD and entity declarations are rejected with
`XML_DTD_FORBIDDEN`. [XML 1.0](https://www.w3.org/TR/xml/)

Attribute values and text remain strings after XML reference and whitespace
normalization. `preserveWhitespace: true` preserves inter-element whitespace
and `xml:space` controls it within the document. `preserveCdata: false` or CLI
`--semantic-cdata` coalesces CDATA with adjacent character data. The adapter
reports invalid syntax and resource limits with source locations and paths.
Source offsets count UTF-16 code units. Columns count Unicode scalar values.

## XML namespaces in AES

For `<ap:client xmlns:ap="https://altopelago.com">Bob</ap:client>`, the adapter emits these records beneath the XML wrapper.

| AES path | Kind | Tag or value |
| --- | --- | --- |
| `$.xml[0]` | NodeLiteral | `ap:client` |
| `$.xml[0].@.["xmlns:ap"]` | StringLiteral | `https://altopelago.com` |
| `$.xml[0][0]` | StringLiteral | `Bob` |

After import, the XML namespace is a [convention namespace in AES](https://aeonite.org/specs/aes-namespaces-v1.html).
The adapter preserves qualified spellings and declarations where they occur.
An XML-aware reader follows the declarations in scope to interpret a prefix,
including inherited declarations and local rebindings. Two prefixes may refer
to the same namespace. A default namespace applies to unprefixed element
names and leaves unprefixed attribute names unqualified.

SANSA can read the declaration at its attribute path. Importing it creates
no local space named `ap`, GP Document label or expanded-name index. An XML
attribute called `ns` retains its original string value.

## Import and export

```js
import { xmlToAes, xmlToAeon, xmlToTelex } from '@altopelago/xml-core';

const source = '<person source="publisher"/>';
const records = xmlToAes(source);
const aeon = xmlToAeon(source, { includeHeader: false });
const telex = xmlToTelex(source);
```

`xmlToAeon` writes `source = |XML|`, `version = "1.0"` and
`mapping = |native|` in `aeon:header.provenance`. Set `sourceMetadata: false`
to omit it. `xmlToDocument` returns the body records and provenance together.
`rootName` changes the import wrapper tag. The playground XML export uses
`xml` and retains authored attributes on the document element, including
`source`. Set `includeDeclarationMetadata: false` to omit the declaration node.
XML export writes UTF-8 text.

```sh
node bin/xml-aes.js --records examples/person.xml
node bin/xml-aes.js --aeon examples/person.xml
node bin/xml-aes.js examples/person.xml
node bin/xml-aes.js --semantic-cdata examples/person.xml
```

Use the [adapter playground](../playground/README.md) for AEON-to-XML export
and the [validation and query example](../examples/validate-and-query/README.md)
for AEOS and SANSA integration. The [feature support matrix](../../../docs/format-adapter-support.md)
describes the other formats.
