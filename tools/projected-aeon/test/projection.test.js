import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  AEON_DOCUMENT_PROJECTION, COMPLETE_AES_PROFILE, DEFAULT_TELEX_LIMITS, encodeTelex, parseTelex, PARTIAL_AES_PROFILE,
  LEGACY_HEADER_MAPPING_REVISION, REVISED_HEADER_MAPPING_REVISION, CANONICAL_HEADER_MAPPING_REVISION, reprojectHeaderCutoverRecords,
  adaptTypeScriptAssignmentEventsToPortableAes,
} from '@altopelago/aeon-aes';
import { canonicalize } from '@altopelago/aeon-canonical';
import { compile } from '@altopelago/aeon-core';
import {
  encodeProjectionContract, normalizeProjectionContract, projectAeon,
  projectAes as projectAesRaw, projectTelex as projectTelexRaw, ProjectionError,
} from '../src/index.js';

const canonicalContext = { inputMappingRevision: CANONICAL_HEADER_MAPPING_REVISION };
const projectAes = (records, options) => projectAesRaw(records, options, canonicalContext);
const projectTelex = (source, options) => projectTelexRaw(source, options, canonicalContext);

function portable(source, options = {}) {
  // This test oracle must not assume which mapping Core's default Telex
  // exporter uses while the providers move through the breaking v1 cutover.
  const compiled = compile(source, {
    target: 'legacy',
    emitAnnotations: false,
    ...options.compile,
  });
  assert.deepEqual(compiled.errors, []);
  const legacy = adaptTypeScriptAssignmentEventsToPortableAes(compiled.events, {
    includeHeaders: true,
    headerFieldNames: [...(compiled.header?.fields.keys() ?? [])],
    ...(options.sourceBytes === undefined ? {} : { sourceBytes: options.sourceBytes }),
  }).events;
  const { records } = reprojectHeaderCutoverRecords(legacy, {
    sourceMappingRevision: LEGACY_HEADER_MAPPING_REVISION,
    targetMappingRevision: CANONICAL_HEADER_MAPPING_REVISION,
  }, { profile: COMPLETE_AES_PROFILE, projection: AEON_DOCUMENT_PROJECTION });
  return { compile: compiled, records, telex: encodeTelex(records, {
    profile: COMPLETE_AES_PROFILE, projection: AEON_DOCUMENT_PROJECTION,
  }) };
}

function body(source) {
  return portable(source).records.filter(record => record.path !== undefined);
}

function diagnostic(code, properties) {
  return error => {
    assert.ok(error instanceof ProjectionError);
    assert.equal(error.code, code);
    for (const [key, value] of Object.entries(properties ?? {})) assert.equal(error[key], value);
    return true;
  };
}

test('default projection matches Canonical AEON byte for byte', () => {
  for (const source of [
    '',
    'aeon:header={}\n',
    'z = "hello\\r\\nworld"\na = ~z\n<product\\A\\:VendorItem(1.00, "name")>\n',
    '\uFEFFx=1\r\ny=[3,2,1]\r\n',
  ]) {
    const canonical = canonicalize(source, { target: 'legacy' });
    assert.deepEqual(canonical.errors, []);
    assert.equal(projectAeon(source), canonical.text);
    assert.equal(projectAeon(source, { version: 1 }), canonical.text);
    assert.equal(projectAeon(canonical.text), canonical.text);
  }
});

test('contract encoding resolves defaults in fixed field order', () => {
  const defaults = normalizeProjectionContract();
  assert.ok(Object.isFrozen(defaults));
  assert.equal(encodeProjectionContract(),
    '{"version":1,"ordered":false,"minimised":false,"line_normalised":false,"target_mode":null,"lossy":false}');
  assert.equal(encodeProjectionContract({ lossy: false, ordered: true, version: 1 }),
    encodeProjectionContract({ ordered: true }));
  assert.notEqual(encodeProjectionContract(), encodeProjectionContract({ line_normalised: true }));
  assert.notEqual(encodeProjectionContract(), encodeProjectionContract({ target_mode: 'transport' }));
  for (const [contract, option] of [
    [{ version: 2 }, 'version'],
    [{ unknown: true }, 'unknown'],
    [{ ordered: 'true' }, 'ordered'],
    [{ minimised: undefined }, 'minimised'],
    [{ target_mode: 'native' }, 'target_mode'],
    [{ lossy: 1 }, 'lossy'],
    [null, undefined],
  ]) assert.throws(() => normalizeProjectionContract(contract), diagnostic('PROJECT_INVALID_CONTRACT', { option }));
});

test('ordering follows reference dependencies and preserves sequence positions', () => {
  const first = 'z = 1\nx = 2\na = ~z\nitems = [{b=1,a=2}, 3, 2]\nb = ~>a\n';
  const second = 'items = [{a=2,b=1}, 3, 2]\nz = 1\na = ~z\nb = ~>a\nx = 2\n';
  const contract = { ordered: true };
  assert.equal(projectAeon(first, contract), projectAeon(second, contract));
  assert.deepEqual(body(projectAeon(first, contract)).map(({ path }) => path), [
    '$.items', '$.items[0]', '$.items[0].a', '$.items[0].b', '$.items[1]', '$.items[2]',
    '$.x', '$.z', '$.a', '$.b',
  ]);
  assert.notEqual(projectAeon(first, contract),
    projectAeon(first.replace(', 3, 2]', ', 2, 3]'), contract));
  const unicode = projectAeon('"𐀀"=2\n"\uE000"=1', contract);
  assert.deepEqual(body(unicode).map(({ value }) => value), ['1', '2']);
});

test('minimisation preserves authored order, significant line breaks and literal values', () => {
  const source = 'aeon:header={mode="transport"}\nz  =  {b = 2, a = " = ,  "}\na=[3, 2]\n';
  const result = projectAeon(source, { minimised: true });
  assert.equal(result, 'aeon:header={\nmode="transport"\n}\nz={\nb=2\na=" = ,  "\n}\na=[3,2]\n');
  assert.deepEqual(body(result), body(source));
});

test('line normalization operates on decoded textual values after trimtick parsing', () => {
  const source = [
    'z = "first\\r\\r\\nsecond\\r\\nthird\\rfourth\\n"',
    'escaped = "one\\r\\ntwo"',
    'physical = `one\r\ntwo`',
    'mixed = `one\r\\ntwo`',
    'mixed_other = `one\\r\ntwo`',
    'trimmed = >`\n  one\\r\\n  two\n`',
    'other = "\\u0085\\u2028\\u2029\\u000b\\u000c"',
    '"key\\r"@{label="line\\r"}:Text["clarifier\\r"] = |symbol\\r|',
    'sep = ^"separator\\r"',
    'address = ~["key\\r"]',
  ].join('\n');
  const original = body(source);
  const contract = { line_normalised: true };
  const result = projectAeon(source, contract);
  const values = body(result).map(({ value }) => value);
  assert.deepEqual(values.slice(0, 7), [
    'first\n\nsecond\nthird\nfourth\n',
    'one\ntwo', 'one\ntwo', 'one\ntwo', 'one\ntwo', 'one\ntwo',
    '\u0085\u2028\u2029\u000b\u000c',
  ]);
  assert.deepEqual(body(result).slice(7), original.slice(7).map(record =>
    record.path.endsWith('.@.label') ? { ...record, value: 'line\n' } : record));
  assert.equal(original[0].value, 'first\r\r\nsecond\r\nthird\rfourth\n');
  assert.equal(projectAeon(result, contract), result);
});

test('normalization falls back to a string when trimming would lose a newline', () => {
  const source = 'text = >`end\\r`';
  const options = { line_normalised: true };
  assert.match(projectAeon(source, options), /text = "end\\n"/u);
  assert.throws(() => projectAeon('text:trimtick = >`end\\r`', options),
    diagnostic('PROJECT_UNREPRESENTABLE', { option: 'line_normalised', path: '$.text' }));
  assert.throws(() => projectAeon(source + '\nref:prose = ~text', options),
    diagnostic('PROJECT_UNREPRESENTABLE', { option: 'line_normalised', path: '$.text' }));
});

test('all three representation options compose and reach a fixed point', () => {
  const source = 'aeon:mode="transport"\nz = "first\\r\\nsecond"\na = ~z\n<item\\id\\(2, 1)>';
  for (const ordered of [false, true]) {
    for (const minimised of [false, true]) {
      for (const line_normalised of [false, true]) {
        const contract = { ordered, minimised, line_normalised };
        const output = projectAeon(source, contract);
        assert.equal(projectAeon(output, contract), output, JSON.stringify(contract));
        assert.equal(body(output).find(record => record.path === '$.z').value,
          line_normalised ? 'first\nsecond' : 'first\r\nsecond');
      }
    }
  }
  const lf = source.replace('\\r\\n', '\\n');
  assert.notEqual(projectAeon(source), projectAeon(lf));
  const contract = { ordered: true, minimised: true, line_normalised: true };
  assert.equal(projectAeon(source, contract), projectAeon(lf, contract));
  assert.equal(projectAeon(source, contract),
    'aeon:header={\nmode="transport"\n}\n<item\\id\\(2,1)>\nz="first\\nsecond"\na=~z\n');
});

test('transport and custom keep nested custom claims and intrinsic structural keys', () => {
  const source = [
    'aeon:mode="custom"',
    's:list<list<VendorItem>>["meta"] = []',
    'x@{quality:VendorLabel="ok"}:VendorNumber=2',
    '<item\\I\\:Vendor<ItemType>(:VendorValue=1)>',
  ].join('\n');
  for (const target_mode of ['transport', 'custom']) {
    const result = projectAeon(source, { target_mode });
    assert.deepEqual(body(result), body(source));
    assert.equal(portable(result).compile.header.fields.get('mode').value, target_mode);
  }
  assert.throws(() => projectAeon(source, { target_mode: 'strict' }),
    diagnostic('PROJECT_CUSTOM_DATATYPE', { option: 'target_mode', path: '$.s' }));
  assert.throws(() => projectAeon('x=[{a:list<list<VendorType>>=[]}]', { target_mode: 'strict' }),
    diagnostic('PROJECT_CUSTOM_DATATYPE', { option: 'target_mode', path: '$.x[0].a' }));
});

test('lossy conversion drops customs, preserves reserved outer claims and infers required reference types', () => {
  const source = [
    'z:Vendor = "hello"',
    'a:Vendor = ~z',
    'b = ~>a',
    'l:list<Vendor>["meta"] = []',
    '<item\\id\\:Vendor(:Other=1)>',
  ].join('\n');
  const result = projectAeon(source, { target_mode: 'strict', lossy: true, ordered: true, minimised: true });
  const records = new Map(body(result).map(record => [record.path, record]));
  assert.equal(records.get('$.z').datatype, 'string');
  assert.equal(records.get('$.a').datatype, 'string');
  assert.equal(records.get('$.a').value, '$.z');
  assert.equal(records.get('$.b').kind, 'PointerReference');
  assert.equal(records.get('$.b').datatype, 'string');
  assert.equal(records.get('$.l').datatype, 'list');
  assert.deepEqual(records.get('$.l').generics, []);
  assert.deepEqual(records.get('$.l').clarifiers, [{ kind: 'StringLiteral', value: 'meta' }]);
  assert.equal(records.get('$.item').tag, 'item');
  assert.equal(records.get('$.item').identity, 'id');
  assert.equal(records.get('$.item').datatype, undefined);
  assert.equal(records.get('$.item[0]').datatype, undefined);
  assert.equal(projectAeon(result, { target_mode: 'strict', lossy: true, ordered: true, minimised: true }), result);
  assert.deepEqual(body(projectAeon('z:Vendor = "hello"', { lossy: true })),
    [{ path: '$.z', kind: 'StringLiteral', value: 'hello' }]);
});

test('mode projection infers required annotation types while retaining optional untyped annotations', () => {
  const source = 'items@{size=1}=[@{visible=true}=1]\n<tag@{visible=true}(1)>';
  for (const target_mode of ['custom', 'strict']) {
    const output = new Map(body(projectAeon(source, { target_mode })).map(record => [record.path, record]));
    assert.equal(output.get('$.items').datatype, 'list');
    assert.equal(output.get('$.items.@.size').datatype, 'number');
    assert.equal(output.get('$.items[0].@.visible').datatype, undefined);
    assert.equal(output.get('$.tag.@.visible').datatype, 'boolean');
  }
});

test('portable AES and Telex recompile complete body and document streams', () => {
  const source = 'aeon:header={mode="transport", label="from\\r\\nAEON"}\n' +
    'z@{note="before\\rafter"} = 9007199254740993\n' +
    '<item\\id\\:Vendor(3, 1)>\na = ~z.@.note\n';
  const { records, telex } = portable(source, { sourceBytes: Buffer.from(source) });
  const snapshot = structuredClone(records);
  const contract = { target_mode: 'strict', lossy: true, line_normalised: true, ordered: true, minimised: true };
  assert.equal(projectAes(records), projectAeon(source));
  assert.equal(projectAes(records, contract), projectAeon(source, contract));
  assert.equal(projectTelex(telex, contract), projectAeon(source, contract));
  assert.deepEqual(records, snapshot);
  const bodyOnly = body(source);
  assert.equal(projectTelex(encodeTelex(bodyOnly)), projectAes(bodyOnly));
});

test('projects a colliding quoted body key separately from the header', () => {
  const bodySource = '"aeon:version" = 4\naeon = { version = 7 }\nclone = ~["aeon:version"]';
  const shorthand = 'aeon:version = 2\n' + bodySource;
  const structured = 'aeon:header = { version = 2 }\n' + bodySource;
  const collision = '$.["aeon:version"]';
  const { records, telex } = portable(structured);
  assert.equal(telex, portable(shorthand).telex);
  assert.equal(records.find(record => record.header === '$.version')?.value, '2');
  assert.equal(records.find(record => record.path === collision)?.value, '4');
  const bodyRecords = records.filter(record => record.path !== undefined);
  for (const options of [{}, { ordered: true, minimised: true, target_mode: 'strict' }]) {
    const output = projectAeon(structured, options);
    assert.equal(projectAeon(shorthand, options), output);
    assert.equal(projectAes(records, options), output);
    assert.equal(projectTelex(telex, options), output);
    const projected = portable(output).records;
    assert.equal(projected.find(record => record.header === '$.version')?.value, '2');
    assert.equal(projected.find(record => record.path === collision)?.value, '4');
    assert.equal(projected.find(record => record.path === '$.aeon.version')?.value, '7');
    assert.equal(projected.find(record => record.path === '$.clone')?.value, collision);
    const bodyOutput = projectTelex(encodeTelex(bodyRecords), options);
    assert.equal(bodyOutput, projectAes(bodyRecords, options));
    assert.equal(bodyOutput, projectAeon(bodySource, options));
    assert.equal(portable(bodyOutput).records.find(record => record.path === collision)?.value, '4');
  }
});

test('requires trusted mapping for portable headers and accepts either source spelling', () => {
  const shorthand = 'aeon:mode = "transport"\n"aeon:mode" = "body"';
  const structured = 'aeon:header = { mode = "transport" }\n"aeon:mode" = "body"';
  assert.equal(projectAeon(shorthand, { minimised: true }),
    projectAeon(structured, { minimised: true }));
  const revised = portable(structured);
  assert.deepEqual(revised.records.map(record => record.header ?? record.path),
    ['$.mode', '$.["aeon:mode"]']);
  assert.equal(projectTelex(revised.telex), projectAes(revised.records));
  const legacy = { header: '$.["aeon:mode"]', kind: 'StringLiteral', value: 'transport' };
  assert.throws(() => projectAesRaw([legacy]), diagnostic('PROJECT_MAPPING_REQUIRED'));
  for (const inputMappingRevision of [LEGACY_HEADER_MAPPING_REVISION, REVISED_HEADER_MAPPING_REVISION]) {
    assert.throws(() => projectAesRaw([legacy], {}, { inputMappingRevision }),
      diagnostic('PROJECT_UNSUPPORTED_MAPPING'));
  }
  assert.throws(() => projectTelexRaw(encodeTelex([legacy], {
    projection: AEON_DOCUMENT_PROJECTION,
  })), diagnostic('PROJECT_MAPPING_REQUIRED'));
});

test('source projection retains its size boundary beyond the portable Telex event cap', () => {
  const body = Array.from({ length: DEFAULT_TELEX_LIMITS.maxEvents + 1 },
    (_, index) => `a${index} = 1`).join('\n');
  for (const source of [body, `aeon:mode = "transport"\n${body}`]) {
    const projected = projectAeon(source, { minimised: true });
    assert.match(projected, /a100000=1\n$/u);
  }
});

test('rejects source references that cross or bypass the header boundary', () => {
  const invalid = [
    ['aeon:version = 2\nref = ~["aeon:version"]', 'MISSING_REFERENCE_TARGET'],
    ['aeon:version = 2\nref = ~>["aeon:version"]', 'MISSING_REFERENCE_TARGET'],
    ['aeon:version = 2\nref = ~aeon.version', 'MISSING_REFERENCE_TARGET'],
    ['aeon:version = 2\nref = ~["aeon:header"].version', 'MISSING_REFERENCE_TARGET'],
    ['aeon:header = { version = ~body }\nbody = 4', 'MISSING_REFERENCE_TARGET'],
    ['aeon:version = 2\nref = ~["aeon:version"]\n"aeon:version" = 4', 'FORWARD_REFERENCE'],
  ];
  for (const [source, code] of invalid) {
    for (const options of [{}, { ordered: true, minimised: true }]) {
      assert.throws(() => projectAeon(source, options), error => {
        assert.equal(error.code, 'PROJECT_INVALID_INPUT');
        assert.equal(error.cause.code, code);
        return true;
      });
    }
  }
});

test('projects ASP Telex with a target that sorts after its references', () => {
  // Captured from ASP #4's strict portable reader after reopening the database.
  const telex = `telex.aes=1
profile=aes.complete.v1

path=$.a
kind=CloneReference
value=$.z

path=$.b
kind=PointerReference
value=$.z

path=$.z
kind=NumberLiteral
value=2
`;
  const { records } = parseTelex(telex);
  const copy = structuredClone(records);
  for (const options of [{}, { ordered: true, minimised: true }, { target_mode: 'strict' }]) {
    const expected = projectAeon('z = 2\na = ~z\nb = ~>z', options);
    assert.equal(projectTelex(telex, options), expected);
    assert.equal(projectAes(records, options), expected);
  }
  assert.deepEqual(records, copy);
  assert.equal(encodeTelex(records, { profile: COMPLETE_AES_PROFILE }), telex);
});

test('reorders movable sibling subtrees without changing fixed list positions', () => {
  const records = [
    { path: '$.record', kind: 'ObjectNode' },
    { path: '$.record.a', kind: 'PointerReference', value: '$.record.z[0].["unit price"]' },
    { path: '$.record.keep', kind: 'NumberLiteral', value: '7' },
    { path: '$.record.z', kind: 'ListNode' },
    { path: '$.record.z[0]', kind: 'ObjectNode' },
    { path: '$.record.z[0].["unit price"]', kind: 'NumberLiteral', value: '4' },
    { path: '$.record.z[1]', kind: 'CloneReference', value: '$.record.z[0].["unit price"]' },
  ];
  const options = { minimised: true };
  const projected = projectTelex(encodeTelex(records), options);
  assert.equal(projected, projectAes(records, options));
  assert.deepEqual(body(projected).map(({ path }) => path), [
    '$.record', '$.record.z', '$.record.z[0]', '$.record.z[0].["unit price"]',
    '$.record.z[1]', '$.record.a', '$.record.keep',
  ]);
  assert.deepEqual(new Map(body(projected).map(row => [row.path, row])),
    new Map(records.map(row => [row.path, row])));
});

test('reorders attribute siblings and keeps colliding header and body records distinct', () => {
  const collision = '$.["aeon:version"]';
  const records = [
    { header: '$.version', kind: 'NumberLiteral', value: '2' },
    { path: '$.owner', kind: 'NumberLiteral', value: '1' },
    { path: '$.owner.@.first', kind: 'PointerReference', value: '$.owner.@.last' },
    { path: '$.owner.@.last', kind: 'CloneReference', value: collision },
    { path: collision, kind: 'NumberLiteral', value: '4' },
  ];
  const telex = encodeTelex(records, { projection: AEON_DOCUMENT_PROJECTION });
  const options = { minimised: true };
  const projected = projectTelex(telex, options);
  assert.equal(projected, projectAes(records, options));
  assert.deepEqual(portable(projected).records, [
    records[0], records[4], records[1], records[3], records[2],
  ]);
  const absentBodyTarget = records.slice(0, -1);
  assert.throws(() => projectAes(absentBodyTarget), error =>
    error.code === 'PROJECT_INVALID_INPUT' && error.cause.code === 'AES_MISSING_REFERENCE_TARGET');
});

test('preserves unrelated Core input diagnostics when repairing reference order', () => {
  const { records: [mode, target, reference] } = portable('aeon:mode = "strict"\nz:number = 2\na:number = ~z');
  const untyped = { path: '$.bad', kind: 'NumberLiteral', value: '7' };
  const options = { projection: AEON_DOCUMENT_PROJECTION };
  const invalid = error => {
    assert.equal(error.code, 'PROJECT_INVALID_INPUT');
    assert.equal(error.cause.code, 'UNTYPED_VALUE_IN_STRICT_MODE');
    assert.equal(error.path, '$.bad');
    return true;
  };
  for (const bodyOrder of [[target, reference], [reference, target]]) {
    const records = [mode, ...bodyOrder, untyped];
    assert.throws(() => projectAes(records), invalid);
    assert.throws(() => projectTelex(encodeTelex(records, options)), invalid);
  }
});

test('rejects portable reference cycles and forward targets in a fixed list', () => {
  const pointer = (path, value) => ({ path, kind: 'PointerReference', value });
  const number = path => ({ path, kind: 'NumberLiteral', value: '1' });
  const fixtures = [
    [pointer('$.a', '$.z'), pointer('$.z', '$.a')],
    [pointer('$.a', '$.a')],
    [
      { path: '$.items', kind: 'ListNode' },
      pointer('$.items[0]', '$.items[1]'),
      number('$.items[1]'),
    ],
    [
      { path: '$.a', kind: 'ObjectNode' },
      number('$.a.y'),
      pointer('$.a.ref', '$.z.y'),
      { path: '$.z', kind: 'ObjectNode' },
      number('$.z.y'),
      pointer('$.z.ref', '$.a.y'),
    ],
  ];
  for (const records of fixtures) {
    const telex = encodeTelex(records);
    assert.deepEqual(parseTelex(telex).records, records);
    for (const ordered of [false, true]) {
      assert.throws(() => projectAes(records, { ordered }), diagnostic('PROJECT_UNREPRESENTABLE'));
      assert.throws(() => projectTelex(telex, { ordered }), diagnostic('PROJECT_UNREPRESENTABLE'));
    }
  }
});

test('portable trimtick claims on references reconstruct the required literal form', () => {
  const { records } = portable('x = >`one\\ntwo`\ny:prose = ~x\n');
  const result = projectAes(records, { minimised: true });
  assert.match(result, /x=>`/u);
  assert.equal(body(result)[0].value, 'one\ntwo');
  assert.equal(body(result)[1].value, '$.x');
});

test('portable datatype comparison uses record contents across JS and Telex', () => {
  const { records, telex } = portable('items:list<string>["labels"] = []');
  const [record] = records;
  const plainData = value => Object.assign(Object.create(null), value);
  const native = plainData({
    ...record,
    generics: record.generics.map(plainData),
    clarifiers: record.clarifiers.map(plainData),
  });
  assert.equal(projectAes([native]), projectTelex(telex));
});

test('invalid Core and portable inputs fail explicitly', () => {
  assert.throws(() => projectAeon('first = ~later\nlater = 1', { ordered: true }),
    diagnostic('PROJECT_INVALID_INPUT', { path: '$.first' }));
  assert.throws(() => projectAeon('aeon:mode="strict"\na=1'),
    diagnostic('PROJECT_INVALID_INPUT', { path: '$.a' }));
  assert.throws(() => projectAes([{ path: '$.missing.x', kind: 'StringLiteral', value: 'abc' }]),
    diagnostic('PROJECT_INVALID_INPUT', { path: '$.missing.x' }));
  assert.throws(() => projectAes([{ path: '$.a', kind: 'NumberLiteral', value: '+1' }]),
    diagnostic('PROJECT_INVALID_INPUT', { path: '$.a' }));
  assert.throws(() => projectTelex(encodeTelex([], { profile: PARTIAL_AES_PROFILE })),
    diagnostic('PROJECT_UNSUPPORTED_PROFILE'));
});

test('Telex checks its declared projection, header order, and provenance', () => {
  const header = { header: '$.label', kind: 'StringLiteral', value: 'label' };
  const value = { path: '$.a', kind: 'NumberLiteral', value: '1' };
  const wire = encodeTelex([value]);
  const document = encodeTelex([header, value], { projection: AEON_DOCUMENT_PROJECTION });
  assert.equal(projectTelex(document), projectAes([header, value]));
  const [preamble, metadata, binding] = document.trimEnd().split('\n\n');
  for (const [invalid, detail] of [
    [wire.replace('\n\n', '\nprojection=other.v1\n\n'), 'AES_UNSUPPORTED_PROJECTION'],
    [document.replace('projection=aeon.document.v1\n', ''), 'AES_HEADER_REQUIRES_PROJECTION'],
    [[preamble, binding, metadata].join('\n\n') + '\n', 'AES_HEADER_ORDER'],
    [wire + 'origin=invalid\n', 'AES_INVALID_ORIGIN'],
    [wire + 'span=0:1\n', 'AES_SPAN_REQUIRES_ORIGIN'],
    [wire.replace('path=$.a\n', ''), 'AES_MISSING_ADDRESS'],
  ]) {
    assert.throws(() => projectTelex(invalid), error =>
      error instanceof ProjectionError && error.code === 'PROJECT_INVALID_INPUT' && error.cause.code === detail);
  }
});

test('portable headers must follow preorder before rendering can regroup them', () => {
  for (const paths of [
    ['$.a', '$.b', '$.a.c'],
    ['$.a.c', '$.a'],
    ['$.a', '$.a.c', '$.a.@.tag'],
    ['$.list', '$.list[1]', '$.list[0]'],
  ]) {
    const records = paths.map(header => ({ header, kind: header === '$.list' ? 'ListNode' : 'ObjectNode' }));
    const wire = 'telex.aes=1\nprojection=aeon.document.v1\n\n' +
      records.map(({ header, kind }) => 'header=' + header + '\nkind=' + kind + '\n').join('\n');
    for (const run of [() => projectAes(records), () => projectTelex(wire)]) {
      assert.throws(run, error => error instanceof ProjectionError &&
        error.code === 'PROJECT_INVALID_INPUT' && error.cause.code === 'AES_HEADER_ORDER');
    }
  }
  const records = ['$.["a.b"]', '$.["a.b"].c', '$.b'].map(header => ({ header, kind: 'ObjectNode' }));
  assert.equal(projectAes(records), projectTelex(encodeTelex(records, { projection: AEON_DOCUMENT_PROJECTION })));
});

test('native AES rejects oversized record arrays before inspecting the first record', () => {
  const oversized = new Array(DEFAULT_TELEX_LIMITS.maxEvents + 1);
  let reads = 0;
  Object.defineProperty(oversized, 0, { get() { reads += 1; return undefined; } });
  assert.throws(() => projectAes(oversized), /AES event count/u);
  assert.equal(reads, 0);
});

test('native AES rejects oversized descriptors before inspecting later components', () => {
  let reads = 0;
  const leaf = { datatype: 'string', get generics() { reads += 1; return []; }, clarifiers: [] };
  const descriptor = child => ({ datatype: 'list', generics: [child], clarifiers: [] });
  const record = { path: '$.a', kind: 'ListNode', ...descriptor(descriptor(descriptor(leaf))) };
  assert.throws(() => projectAes([record]), error =>
    error instanceof ProjectionError && error.code === 'PROJECT_INVALID_INPUT' &&
    error.cause.code === 'AES_DATATYPE_DEPTH' && error.path === '$.a');
  assert.equal(reads, 0);
  const valid = { path: '$.a', kind: 'ListNode', ...descriptor({ datatype: 'string', generics: [], clarifiers: [] }) };
  assert.match(projectAes([valid]), /a:list<string>/u);
});

test('CLI reads source and Telex, emits only the projection, and reports errors', () => {
  const cli = fileURLToPath(new URL('../bin/aeon-project.js', import.meta.url));
  const source = 'a = "one\\r\\ntwo"\n';
  const contract = { line_normalised: true, minimised: true };
  const args = ['--line-normalised', '--minimised'];
  const expected = projectAeon(source, contract);
  for (const [input, inputArgs] of [
    [source, []], [portable(source).telex, ['--from', 'telex']],
  ]) {
    const result = spawnSync(process.execPath, [cli, ...args, ...inputArgs, '-'], { input, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, expected);
    assert.equal(result.stderr, '');
  }
  const document = portable('aeon:mode = "transport"\na = 1').telex;
  const missingMapping = spawnSync(process.execPath, [cli, '--from', 'telex', '-'], {
    input: document, encoding: 'utf8',
  });
  assert.equal(missingMapping.status, 1);
  assert.equal(missingMapping.stdout, '');
  assert.equal(JSON.parse(missingMapping.stderr).code, 'PROJECT_MAPPING_REQUIRED');
  const mapped = spawnSync(process.execPath, [cli, '--from', 'telex',
    '--header-mapping-revision', CANONICAL_HEADER_MAPPING_REVISION, '-'], {
    input: document, encoding: 'utf8',
  });
  assert.equal(mapped.status, 0, mapped.stderr);
  assert.equal(mapped.stdout, projectAeon('aeon:mode = "transport"\na = 1'));
  const malformed = spawnSync(process.execPath, [cli], { input: Buffer.from([0xff]), encoding: 'utf8' });
  assert.equal(malformed.status, 1);
  assert.equal(malformed.stdout, '');
  assert.equal(JSON.parse(malformed.stderr).code, 'PROJECT_INVALID_INPUT');
  const invalidMode = spawnSync(process.execPath, [cli, '--target-mode', 'unknown'], {
    input: Buffer.from([0xff]), encoding: 'utf8',
  });
  assert.equal(invalidMode.status, 1);
  assert.equal(invalidMode.stdout, '');
  assert.equal(JSON.parse(invalidMode.stderr).code, 'PROJECT_INVALID_CONTRACT');
});
