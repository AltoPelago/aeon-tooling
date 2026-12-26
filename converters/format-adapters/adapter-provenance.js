const sources = new Set(['JSON', 'TOML', 'YAML', 'XML', 'ALOG']);
const mappings = new Set(['native', 'root']);

export function adapterProvenance(source, mapping, options = {}, version) {
  if (options.sourceMetadata === false) return undefined;
  return { source, mapping, ...(version === undefined ? {} : { version }) };
}

export function isAdapterProvenance({ source, mapping, version }) {
  return sources.has(source) && mappings.has(mapping)
    && (version === undefined || (typeof version === 'string' && /^\d+(?:\.\d+)*$/u.test(version)));
}

export function adapterHeaderLines(provenance) {
  const lines = [
    'aeon:header = {',
    '  encoding = "utf-8"',
    '  mode = "transport"',
    '  profile = "core"',
  ];
  if (provenance) {
    const { source, mapping, version } = provenance;
    if (!isAdapterProvenance(provenance)) throw new TypeError('Invalid source adapter provenance');
    lines.push('  provenance = {', `    mapping = |${mapping}|`, `    source = |${source}|`);
    if (version !== undefined) lines.push(`    version = "${version}"`);
    lines.push('  }');
  }
  return [...lines, '  version = "1.0"', '}'];
}

// Candidate AEON output only. Use the caller's matching implementation for the
// complete document. The published Telex writers retain their body-only pin.
export function renderCandidateDocument(records, options) {
  if (options.aeonTarget !== 'header-prose') throw new TypeError('Unknown AEON output target');
  const reconstruct = options.canonical?.reconstructHeaderProse;
  if (typeof reconstruct !== 'function') throw new TypeError('Expected a matching candidate canonical module');
  if (options.sortKeys === false || options.annotations?.length) {
    throw new TypeError('Candidate canonical output cannot retain custom ordering or source annotations');
  }
  const fields = [];
  if (options.includeHeader !== false) {
    fields.push({header: '$.mode', kind: 'SymbolicLiteral', value: 'transport'},
      {header: '$.profile', kind: 'StringLiteral', value: 'core'});
    const provenance = options.provenance;
    if (provenance) {
      if (!isAdapterProvenance(provenance)) throw new TypeError('Invalid source adapter provenance');
      fields.push({header: '$.provenance', kind: 'ObjectNode'},
        {header: '$.provenance.mapping', kind: 'SymbolicLiteral', value: provenance.mapping},
        {header: '$.provenance.source', kind: 'SymbolicLiteral', value: provenance.source});
      if (provenance.version !== undefined) {
        fields.push({header: '$.provenance.version', kind: 'StringLiteral', value: provenance.version});
      }
    }
    fields.push({header: '$.version', kind: 'SeparatorLiteral', value: '1.0'});
  }
  // Match the provider's default maxEvents before walking or copying the body.
  if (records.length > 100_000 - fields.length) throw new TypeError('AES_LIMIT_EXCEEDED');
  if (records.some(record => 'header' in record)) {
    throw new TypeError('Source adapters take body records only');
  }
  const result = reconstruct(fields.concat(records));
  if (!result.ok) throw new TypeError(result.error.code);
  return result.text;
}
