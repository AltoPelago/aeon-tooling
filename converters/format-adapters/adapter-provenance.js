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
