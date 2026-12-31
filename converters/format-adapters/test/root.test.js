import { kindKey } from '../examples/validate-and-query/fixture-contract.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { jsonToAes, jsonToAeon, jsonToTelex } from '../json-core/src/index.js';
import { tomlToAes, tomlToAeon, tomlToTelex } from '../toml-core/src/index.js';
import { xmlToAes, xmlToAeon, xmlToTelex } from '../xml-core/src/index.js';
import { alogToAes, alogToAeon, alogToTelex } from '../alog-core/src/index.js';
import { yamlToAes, yamlToAeon, yamlToTelex } from '../yaml-core/src/index.js';
const coreUrl = new URL('../../../../aeon/implementations/typescript/packages/core/dist/index.js', import.meta.url);
const aesUrl = new URL('../../../../aeon/implementations/typescript/packages/aes/dist/index.js', import.meta.url);
const core = existsSync(coreUrl) ? await import(coreUrl.href) : null;
const aes = existsSync(aesUrl) ? await import(aesUrl.href) : null;
// The published fixture and current sibling builds both emit canonical headers.
const providerMappingRevision = process.env.AEON_CORE_TELEX_HEADER_MAPPING_REVISION
  ?? aes?.CANONICAL_HEADER_MAPPING_REVISION;
if (aes && providerMappingRevision !== aes.LEGACY_HEADER_MAPPING_REVISION
    && providerMappingRevision !== aes.CANONICAL_HEADER_MAPPING_REVISION) {
  throw new TypeError('Unsupported AEON Core Telex header mapping revision');
}
function revisedRecords(records) {
  if (providerMappingRevision === aes.CANONICAL_HEADER_MAPPING_REVISION) return records;
  return aes.reprojectHeaderCutoverRecords(records, {
    sourceMappingRevision: aes.LEGACY_HEADER_MAPPING_REVISION,
    targetMappingRevision: aes.CANONICAL_HEADER_MAPPING_REVISION,
  }, { profile: aes.COMPLETE_AES_PROFILE, projection: aes.AEON_DOCUMENT_PROJECTION }).records;
}
const candidate = process.env.AEON_ROOT && pathToFileURL(resolve(process.env.AEON_ROOT, 'implementations/typescript/packages') + '/');
const canonical = candidate && await import(new URL('canonical/dist/index.js', candidate));
const candidateCore = candidate && await import(new URL('core/dist/index.js', candidate));

const cases = [
  ['JSON', '{"name":"Alice","":{"":1}}', '$.name', 'native', jsonToAes, jsonToAeon, jsonToTelex],
  ['JSON', '[]', '$.[""]', 'root', jsonToAes, jsonToAeon, jsonToTelex],
  ['JSON', '42', '$.[""]', 'root', jsonToAes, jsonToAeon, jsonToTelex],
  ['TOML', 'name="Alice"\n""={""=1}', '$.name', 'native', tomlToAes, tomlToAeon, tomlToTelex, '1.0'],
  ['XML', '<?xml version="1.0"?><p source="publisher">hi<b/>there</p>', '$.xml', 'native', xmlToAes, xmlToAeon, xmlToTelex, '1.0'],
  ['ALOG', '&LOG v1\n1, |active|, &UTF8, ^abc, #ff, !none', '$.[""]', 'root', alogToAes, alogToAeon, alogToTelex, '1'],
  ['YAML', 'a: [1, 2]\n"": "yes"', '$.a', 'native', yamlToAes, yamlToAeon, yamlToTelex, '1.2'],
  ['YAML', '[1, 2]', '$.[""]', 'root', yamlToAes, yamlToAeon, yamlToTelex, '1.2'],
];

for (const [format, input, path, mapping, toAes, toAeon, toTelex, version] of cases) {
  const label = format + ' (' + input.slice(0, 20) + ')';
  if (candidate) test(label + ': explicit candidate canonical output', () => {
    for (const sourceMetadata of [false, true]) {
      const options = { aeonTarget: 'header-prose', canonical, sourceMetadata };
      const text = toAeon(input, options);
      assert.match(text, /^:aeon = \{\n  mode = \|transport\|\n  profile = "core"\n/);
      assert.match(text, /  version = \^1\.0\n\}\n\n/);
      const result = candidateCore.inspectAeon(text);
      assert.deepEqual(result.errors, []);
      assert.equal(result.events.some(event => event.normalizedPath === '$.<"aeon">.provenance.source' && event.value.value === format), sourceMetadata);
      assert.equal(canonical.canonicalizeHeaderProse(text).text, text);
      assert.doesNotMatch(toAeon(input, { ...options, includeHeader: false }), /^:aeon/);
    }
    assert.throws(() => toAeon(input, {aeonTarget: 'header-prose'}), /matching candidate/);
  });

  test(label + ': effective mapping and header provenance', () => {
    assert.ok(toAes(input).some(record => record.path === path));
    assert.ok(toAes(input).every(record => !record.path.startsWith(path + '.@.source')));
    const source = toAeon(input, { sortKeys: false });
    assert.match(source, /^aeon:header = \{/);
    assert.ok(source.includes('  provenance = {\n    mapping = |' + mapping + '|\n    source = |' + format + '|'));
    if (version) assert.ok(source.includes('    version = "' + version + '"'));
    assert.doesNotMatch(toAeon(input, { sourceMetadata: false }), /provenance = /);
    assert.doesNotMatch(toAeon(input, { includeHeader: false }), /provenance = /);
  });

  test(label + ': Core body and document projections', {
    skip: (!core || !aes) && 'Built sibling AEON Core/AES unavailable',
  }, () => {
    const expected = toTelex(input);
    for (const sourceMetadata of [true, false]) {
      const rendered = toAeon(input, { sourceMetadata, sortKeys: false });
      const body = core.compileToTelex(rendered, { compile: { target: 'legacy' } });
      const document = core.compileToTelex(rendered, { compile: { target: 'legacy' }, includeHeaders: true });
      assert.deepEqual(body.compile.errors, []);
      assert.deepEqual(document.compile.errors, []);
      const provenance = document.compile.header.fields.get('provenance');
      assert.deepEqual(provenance && Object.fromEntries(provenance.bindings.map(binding => [binding.key, binding.value.value])),
        sourceMetadata ? { mapping, source: format, ...(version && { version }) } : undefined);
      assert.equal(body.telex, expected);
      const revised = revisedRecords(document.records);
      assert.deepEqual(revised.filter(record => 'path' in record), body.records);
      assert.equal(revised.some(record => record.header === '$.provenance'), sourceMetadata);
      assert.equal(document.compile.events.some(event =>
        event.sourcePlane === 'header' && event.normalizedPath === '$.<"aeon">.provenance.mapping'), sourceMetadata);
    }
  });
}

test('JSON provenance on and off preserves an authored body key and exact Telex', {
  skip: (!core || !aes) && 'Built sibling AEON Core/AES unavailable',
}, () => {
  const input = '{"aeon:provenance":"authored","label":"café"}';
  const path = '$.["aeon:provenance"]';
  const expected = [
    { path, kind: 'StringLiteral', value: 'authored' },
    { path: '$.label', kind: 'StringLiteral', value: 'café' },
  ];
  const expectedTelex = core.encodeTelex(expected);

  for (const sourceMetadata of [true, false]) {
    const source = jsonToAeon(input, { sourceMetadata, sortKeys: false });
    const body = core.compileToTelex(source, { compile: { target: 'legacy' } });
    const document = core.compileToTelex(source, { compile: { target: 'legacy' }, includeHeaders: true });
    assert.deepEqual(body.compile.errors, []);
    assert.deepEqual(document.compile.errors, []);
    assert.deepEqual(body.records, expected);
    assert.equal(body.telex, expectedTelex);
    assert.equal(jsonToTelex(input, { sourceMetadata }), expectedTelex);
    const revised = revisedRecords(document.records);
    assert.deepEqual(revised.filter(record => 'path' in record), expected);
    assert.equal(revised.some(record => record.header === '$.provenance'), sourceMetadata);
  }
});

test('empty names stay unique, with or without a root wrapper', () => {
  const converters = [
    [jsonToAes, '{"":{"":1}}'],
    [tomlToAes, '""={""=1}'],
    [yamlToAes, '"": {"": 1}'],
  ];
  for (const [toAes, source] of converters) {
    assert.equal(toAes(source).at(-1).path, '$.[""].[""]');
    assert.equal(toAes(source, { mapping: 'root' }).at(-1).path, '$.[""].[""].[""]');
  }
  assert.throws(() => jsonToAes('{"":1,"":2}'), /Duplicate/);
  assert.throws(() => tomlToAes('""=1\n""=2'), /uplicate/);
});

test('limits count data events independently of provenance', () => {
  assert.equal(jsonToAes('{}', { limits: { maxEvents: 1 } }).length, 0);
  assert.equal(tomlToAes('a=1', { limits: { maxEvents: 1 } }).length, 1);
  assert.equal(xmlToAes('<p/>', { limits: { maxEvents: 2 } }).length, 2);
  assert.throws(() => xmlToAes('<p/>', { limits: { maxEvents: 1 } }), /event count/);
  assert.throws(() => jsonToAes('{"a":1}', { mapping: 'root', limits: { maxEvents: 1 } }), { code: 'JSON_LIMIT_EXCEEDED' });
});

test('CLIs emit native data by default and expose explicit root mapping for objects', () => {
  const cases = [
    ['json', '{"a":1}', '$.a', 'native'],
    ['json', '42', '$.[""]', 'root'],
    ['toml', 'a=1', '$.a', 'native'],
    ['xml', '<p/>', '$.xml', 'native'],
    ['alog', '&LOG v1\n1', '$.[""]', 'root'],
    ['yaml', 'a: 1', '$.a', 'native'],
  ];
  for (const [format, input, path, mapping] of cases) {
    const bin = fileURLToPath(new URL('../' + format + '-core/bin/' + format + '-aes.js', import.meta.url));
    const run = (...args) => {
      const result = spawnSync(process.execPath, [bin, ...args], { input, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    assert.equal(JSON.parse(run('--records'))[0].path, path);
    assert.ok(run('--aeon').includes('mapping = |' + mapping + '|'));
    if (path === '$.a') {
      assert.equal(JSON.parse(run('--root', '--records'))[0].path, '$.[""]');
      assert.ok(run('--root', '--aeon').includes('mapping = |root|'));
    }
  }
});
const integrationUrls = [
  new URL('../../../../aeon/implementations/typescript/packages/aeos/dist/index.js', import.meta.url),
  new URL('../../../../sansa/src/index.js', import.meta.url),
  new URL('../../../../sansa/tools/query-web/runtime.mjs', import.meta.url),
];
test('explicit root mapping supports AEOS constraints and SANSA empty-member queries', {
  skip: !integrationUrls.every(url => existsSync(url)) && 'Built AEOS/SANSA sibling integrations unavailable',
}, async () => {
  const [aeos, sansa, runtime] = await Promise.all(integrationUrls.map(url => import(url.href)));
  const schema = { rules: [
    {path: '$.[""]', constraints: {required: true, [kindKey]: 'ObjectNode'}},
    {path: '$.[""].age', constraints: {required: true, [kindKey]: 'NumberLiteral', min_value: '18'}},
  ]};
  const telex = jsonToTelex('{"age":42,"name":"Alice"}', { mapping: 'root' });
  const valid = aeos.validateTelex(telex, schema);
  assert.equal(valid.ok, true, JSON.stringify(valid.errors));
  assert.equal(aeos.validateTelex(jsonToTelex('{"age":12}', { mapping: 'root' }), schema).ok, false);
  const loaded = await runtime.namespaceFromTelexSource(telex);
  assert.equal(loaded.ok, true, JSON.stringify(loaded));
  const result = sansa.evaluateQuery('from $.[""] where .age >= 18 select .name', loaded.namespace);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].value.bindings[0].value, 'Alice');
});

if (candidate) test('candidate output counts generated fields before reading any over-limit body slot', async () => {
  const { aesToAeon } = await import('../toml-core/src/aeon.js');
  for (const includeHeader of [false, true]) {
    const records = new Array(includeHeader ? 99_998 : 100_001);
    Object.defineProperty(records, 0, { get() { throw new Error('read past budget'); } });
    assert.throws(() => aesToAeon(records, { aeonTarget: 'header-prose', canonical, includeHeader }), /AES_LIMIT_EXCEEDED/);
  }
});

if (candidate) test('candidate output preserves prose identity, descriptor absence and literal payload keys', async () => {
  const { aesToAeon } = await import('../json-core/src/aeon.js');
  const options = { aeonTarget: 'header-prose', canonical, includeHeader: false };
  const events = [
    { path: '$.["aeon:mode"]', kind: 'ProseLiteral', value: 'A' },
    { path: '$.body', kind: 'StringLiteral', value: 'A\n' }
  ];
  const result = candidateCore.inspectAeon(aesToAeon(events, options));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(candidateCore.adaptTypeScriptAssignmentEventsToPortableAes(result.events, {
    includeHeaders: true, headerMapping: 'revised'
  }).events, events);
  assert.throws(() => aesToAeon([{...events[0], value: '  A'}], options));
  assert.throws(() => aesToAeon([{header: '$.mode', kind: 'SymbolicLiteral', value: 'strict'}], options));
});
