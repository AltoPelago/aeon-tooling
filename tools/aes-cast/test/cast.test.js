import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  COMPLETE_AES_PROFILE, encodeTelex, parseDatatypeDescriptor, parseTelex, validateTelexRecords,
} from '@altopelago/aeon-aes';
import { jsonToAes, jsonToTelex } from '../../../converters/format-adapters/json-core/src/index.js';
import { AesCastError, castAes, castTelex } from '../src/index.js';

const invoice = '{"invoice":{"lines":[{"price":"125.40"},{"price":"90071992547409931234567890.00100"}]}}';
const invoiceSelector = '$.invoice.lines.*.price';
const decimal = parseDatatypeDescriptor('decimal');
const inbound = {
  selector: invoiceSelector, fromKind: 'StringLiteral', fromDatatype: null,
  conversion: 'text-to-decimal', toDatatype: 'decimal',
};
const outbound = {
  selector: invoiceSelector, fromKind: 'RadixLiteral', fromDatatype: 'decimal',
  conversion: 'decimal-to-text', toDatatype: null,
};
const string = (path, value, fields = {}) => ({ path, kind: 'StringLiteral', value, ...fields });

test('casts adapter output in both directions without losing decimal scale', () => {
  const imported = jsonToAes(invoice).map(Object.freeze);
  Object.freeze(imported);
  const prices = imported.filter(event => event.path.endsWith('.price'));
  const result = castAes(imported, { rules: [inbound] });
  assert.deepEqual(result.map(event => event.path), imported.map(event => event.path));
  assert.deepEqual(result.filter(event => event.kind === 'RadixLiteral'),
    prices.map(event => ({ ...event, kind: 'RadixLiteral', ...decimal })));
  assert.strictEqual(result[1], imported[1]);
  assert.equal(validateTelexRecords(result).valid, true);
  assert.deepEqual(castAes(result, { rules: [outbound] }), imported);
});

test('guards, assigns and removes the complete datatype descriptor', () => {
  const event = string('$.id', 'A-01');
  const tag = { selector: '$.id', fromKind: 'StringLiteral', toDatatype: 'record<string>["v1"]' };
  const [typed] = castAes([event], { rules: [tag] });
  assert.deepEqual(typed, { ...event, ...parseDatatypeDescriptor(tag.toDatatype) });
  const clear = { ...tag, fromDatatype: tag.toDatatype, toDatatype: null };
  assert.deepEqual(castAes([typed], { rules: [clear] }), [event]);
  assert.throws(() => castAes([typed], { rules: [{ ...clear, fromDatatype: 'record<string>["v2"]' }] }),
    { code: 'CAST_SOURCE_DATATYPE', path: event.path, rule: 1 });
  assert.throws(() => castAes([typed], { rules: [{ ...clear, fromDatatype: null }] }),
    { code: 'CAST_SOURCE_DATATYPE', path: event.path, rule: 1 });
});

test('preserves references, attributes, identity, node tags, paths and supplied order', () => {
  const origin = 'sha256:' + 'a'.repeat(64);
  const event = string('$.entry[0]', '-0.00', { identity: 'price', origin, span: '7:12' });
  const records = [
    { path: '$.ref', kind: 'PointerReference', value: event.path, origin },
    { path: '$.entry', kind: 'NodeLiteral', tag: 'entry', origin },
    event,
    string('$.entry[0].@.label', 'original', { origin, span: '14:22' }),
  ];
  const policy = { rules: [{ ...inbound, selector: '$.entry.*' }] };
  const result = castAes(records, policy);
  assert.deepEqual(result.map(record => record.path), records.map(record => record.path));
  assert.deepEqual(result[2], {
    path: event.path, kind: 'RadixLiteral', value: '-0.00', identity: 'price', ...decimal,
  });
  for (const index of [0, 1, 3]) assert.strictEqual(result[index], records[index]);
  assert.equal(event.origin, origin);
  assert.equal(event.span, '7:12');
  const noChange = { selector: event.path, fromKind: 'StringLiteral', toDatatype: null };
  assert.strictEqual(castAes(records, { rules: [noChange] })[2], event);
});

test('matches quoted keys, ordered children and actual indexes, including sparse AES lists', () => {
  const group = '$.["a.@.[0]"]';
  const key = '["\\u0000"]';
  const recordPath = group + '.' + key;
  const records = [
    { path: group, kind: 'ObjectNode' },
    string(recordPath, '123'),
    { path: '$.items', kind: 'ListNode' },
    string('$.items[9007199254740993]', '+000.20'),
    string('$.items[0]', '5'),
  ];
  const result = castAes(records, { rules: [
    { ...inbound, selector: group + '.*' },
    { ...inbound, selector: '$.items.*' },
  ] });
  assert.deepEqual(result.filter(event => event.kind === 'RadixLiteral').map(event => [event.path, event.value]), [
    [recordPath, '123'], ['$.items[9007199254740993]', '+000.20'], ['$.items[0]', '5'],
  ]);
  assert.deepEqual(castAes(records, { rules: [{ ...inbound, selector: recordPath }] })[1], result[1]);
});

test('a wildcard admits an existing empty collection and requires fields on every matched parent', () => {
  const policy = { rules: [inbound] };
  const empty = jsonToAes('{"invoice":{"lines":[]}}');
  assert.deepEqual(castAes(empty, policy), empty);
  for (const [json, code, path] of [
    ['{"invoice":{}}', 'CAST_MISSING_PATH', '$.invoice.lines'],
    ['{"invoice":{"lines":"wrong"}}', 'CAST_EXPECTED_CONTAINER', '$.invoice.lines'],
    ['{"invoice":{"lines":[{"price":"1"},{}]}}', 'CAST_MISSING_PATH', '$.invoice.lines[1].price'],
    ['{"invoice":{"lines":[{"price":1}]}}', 'CAST_SOURCE_KIND', '$.invoice.lines[0].price'],
  ]) {
    assert.throws(() => castAes(jsonToAes(json), policy), { code, path, rule: 1 });
  }
  assert.throws(() => castAes([], { rules: [{ ...inbound, selector: '$.absent' }] }),
    { code: 'CAST_MISSING_PATH', path: '$.absent', rule: 1 });
});

test('rejects invalid decimal text, implicit radix bases and unsupported selectors', () => {
  for (const value of [' 1', '1\n', '1e3', '1_000', '%1', '.50', '1.']) {
    assert.throws(() => castAes([string('$.price', value)], { rules: [{ ...inbound, selector: '$.price' }] }),
      { code: 'CAST_INVALID_DECIMAL', path: '$.price', rule: 1 });
  }
  const value = { path: '$.price', kind: 'RadixLiteral', value: '1' };
  assert.throws(() => castAes([value], {
    rules: [{ selector: value.path, fromKind: value.kind, conversion: 'decimal-to-text' }],
  }), { code: 'CAST_DECIMAL_DATATYPE', path: value.path, rule: 1 });
  assert.throws(() => castAes([], { rules: [{ ...inbound, selector: '$.*', toDatatype: 'radix[2]' }] }),
    { code: 'CAST_DECIMAL_DATATYPE', rule: 1 });
  for (const selector of ['$', '$.**', '$.price.@.source', '$.price#string', '?.price']) {
    assert.throws(() => castAes([], { rules: [{ ...inbound, selector }] }),
      { code: 'CAST_UNSUPPORTED_SELECTOR', rule: 1 });
  }
});

test('competing rules fail against the original input and leave it intact', () => {
  const input = jsonToAes(invoice);
  const exact = { ...outbound, selector: '$.invoice.lines[1].price' };
  const snapshot = structuredClone(input);
  assert.throws(() => castAes(input, { rules: [inbound, exact] }), {
    code: 'CAST_RULE_CONFLICT', firstRule: 1, rule: 2, path: exact.selector,
  });
  assert.deepEqual(input, snapshot);
});

test('checks the complete body profile at both entry points', () => {
  const policy = { rules: [] };
  const incomplete = [string('$.missing.child', 'value')];
  assert.throws(() => castAes(incomplete, policy), {
    name: AesCastError.name, code: 'CAST_INVALID_INPUT', detailCode: 'AES_MISSING_PARENT',
  });
  assert.throws(() => castTelex(encodeTelex(incomplete, { profile: 'aes.partial.v1' }), policy),
    { code: 'CAST_UNSUPPORTED_PROFILE' });
  assert.throws(() => castTelex(encodeTelex([], { projection: 'aeon.document.v1' }), policy),
    { code: 'CAST_UNSUPPORTED_PROFILE' });
  const header = { header: '$.mode', kind: 'StringLiteral', value: 'strict' };
  assert.throws(() => castAes([header], policy), { code: 'CAST_INVALID_INPUT' });
  assert.throws(() => castTelex(encodeTelex([header], {
    projection: 'aeon.document.v1',
  }), policy), { code: 'CAST_UNSUPPORTED_PROFILE' });
  const quotedBody = string('$.["aeon:mode"]', 'body');
  assert.deepEqual(castAes([quotedBody], policy), [quotedBody]);
  assert.equal(castTelex(encodeTelex([quotedBody]), policy), encodeTelex([quotedBody]));
  assert.throws(() => castTelex('not telex', policy),
    { code: 'CAST_INVALID_INPUT', detailCode: 'TELEX_INVALID_PREAMBLE', line: 1 });
});

test('accepts supplementary Unicode and rejects malformed native text', () => {
  const policy = { rules: [] };
  const event = string('$.text', '𝄞\0🙂', { identity: '項目🙂' });
  assert.deepEqual(castAes([event], policy), [event]);
  assert.deepEqual(parseTelex(castTelex(encodeTelex([event]), policy)).records, [event]);
  for (const [field, text] of [['value', '\ud800'], ['identity', 'id\udfff']]) {
    assert.throws(() => castAes([{ ...event, [field]: text }], policy), {
      code: 'CAST_INVALID_INPUT', detailCode: 'AES_INVALID_UNICODE_SCALAR', path: event.path, field,
    });
  }
});

test('validates decoded Unicode in canonical member paths', () => {
  const pathOf = key => '$.[' + JSON.stringify(key) + ']';
  const policy = { rules: [{ selector: '$.*', fromKind: 'StringLiteral', toDatatype: 'tag' }] };
  const valid = [string(pathOf('a🙂'), 'value'), string(pathOf('literal \\ud800'), 'value')];
  assert.deepEqual(parseTelex(castTelex(encodeTelex(valid), policy)).records, castAes(valid, policy));
  const path = pathOf('member\ud800');
  const invalid = [string(path, 'value')];
  const expected = { code: 'CAST_INVALID_INPUT', detailCode: 'AES_INVALID_PATH', field: 'path', path };
  assert.throws(() => castAes(invalid, policy), expected);
  assert.throws(() => castTelex(encodeTelex(invalid), policy), expected);
});

test('uses raised datatype limits for policy descriptors, guards and Telex output', () => {
  const event = string('$.value', 'value');
  const datatype = 'tag["x", "y"]';
  const options = { limits: { maxClarifierValues: 2 } };
  const tag = { selector: event.path, fromKind: 'StringLiteral', toDatatype: datatype };
  const clear = { ...tag, fromDatatype: datatype, toDatatype: null };
  const [typed] = castAes([event], { rules: [tag] }, options);
  assert.deepEqual(typed.clarifiers.map(clarifier => clarifier.value), ['x', 'y']);
  assert.deepEqual(castAes([typed], { rules: [clear] }, options), [event]);
  const telex = castTelex(encodeTelex([event]), { rules: [tag] }, options);
  assert.deepEqual(parseTelex(telex, options).records, [typed]);
  assert.equal(castTelex(telex, { rules: [clear] }, options), encodeTelex([event]));
});

test('rejects qualifier syntax before parsing while allowing colons in quoted members', () => {
  const path = '$.[' + JSON.stringify('a\\":é') + ']';
  const record = string(path, 'value');
  const rule = { selector: path, fromKind: 'StringLiteral', toDatatype: 'tag' };
  assert.equal(castAes([record], { rules: [rule] })[0].datatype, 'tag');
  for (const qualifier of [':example', ':example(other(value))', ':']) {
    assert.throws(() => castAes([record], { rules: [{ ...rule, selector: path + qualifier }] }),
      { code: 'CAST_UNSUPPORTED_SELECTOR', message: 'Casting selectors do not accept qualifiers', rule: 1 });
  }
});

test('rejects oversized native arrays before inspecting their records', () => {
  const policy = { rules: [] };
  const options = { limits: { maxEvents: 2 } };
  const admitted = [string('$.one', '1'), string('$.two', '2')];
  assert.deepEqual(castAes(admitted, policy, options), admitted);
  for (const length of [4, 8]) {
    let reads = 0;
    const records = new Array(length).fill(admitted[0]);
    Object.defineProperty(records, '0', { get() { reads += 1; return admitted[0]; } });
    assert.throws(() => castAes(records, policy, options), {
      code: 'CAST_INVALID_INPUT', detailCode: 'AES_LIMIT_EXCEEDED', counter: 'max_events', observed: length, limit: 2,
    });
    assert.equal(reads, 0);
  }
});

test('counts the projected Telex payload before staging more records', t => {
  const datatype = 'label["' + '𝄞'.repeat(24) + '"]';
  const rule = { selector: '$.*', fromKind: 'StringLiteral', toDatatype: datatype };
  const records = Array.from({ length: 8 }, (_, index) => string('$.item' + index, '1'));
  const profile = COMPLETE_AES_PROFILE;
  const encode = events => encodeTelex(events, { profile });
  const bytesPerEvent = Buffer.byteLength('$.item0StringLiteral1' + datatype);
  const limit = Buffer.byteLength(profile) + bytesPerEvent * 2;
  const options = { limits: { maxDecodedPayloadBytes: limit } };
  assert.equal(parseTelex(castTelex(encode(records.slice(0, 2)), { rules: [rule] }, options)).records.length, 2);

  for (const length of [4, 8]) {
    const clone = t.mock.method(globalThis, 'structuredClone');
    try {
      assert.throws(() => castTelex(encode(records.slice(0, length)), { rules: [rule] }, options), {
        code: 'CAST_INVALID_OUTPUT', detailCode: 'TELEX_LIMIT_EXCEEDED', counter: 'max_decoded_payload_bytes',
        path: '$.item2', rule: 1, observed: limit + bytesPerEvent, limit,
      });
      assert.equal(clone.mock.callCount(), 3);
    } finally {
      clone.mock.restore();
    }
  }
});

test('reports the binding and cast rule on Telex output limits', () => {
  const records = [string('$.value', 'value')];
  const datatype = 'label["abcdefghijklmnopqrstuvwx"]';
  const policy = { rules: [{ selector: '$.value', fromKind: 'StringLiteral', toDatatype: datatype }] };
  const limit = Buffer.byteLength('datatype=' + datatype);
  assert.doesNotThrow(() => castTelex(encodeTelex(records), policy, { limits: { maxLineBytes: limit } }));
  assert.throws(() => castTelex(encodeTelex(records), policy, { limits: { maxLineBytes: limit - 1 } }), {
    code: 'CAST_INVALID_OUTPUT', detailCode: 'TELEX_LIMIT_EXCEEDED', line: 5,
    counter: 'max_line_bytes', observed: limit, limit: limit - 1, rule: 1, path: '$.value',
  });
  const previous = string('$.previous', 'text', { ...decimal, identity: 'previous' });
  const explicit = encodeTelex([previous, ...records], { profile: COMPLETE_AES_PROFILE });
  assert.throws(() => castTelex(explicit, policy, { limits: { maxLineBytes: limit - 1 } }), {
    code: 'CAST_INVALID_OUTPUT', line: 12, rule: 1, path: '$.value',
  });
  assert.doesNotThrow(() => castTelex(encodeTelex(records), policy, { limits: { maxFieldsPerEvent: 4 } }));
  assert.throws(() => castTelex(encodeTelex(records), policy, { limits: { maxFieldsPerEvent: 3 } }), {
    code: 'CAST_INVALID_OUTPUT', detailCode: 'TELEX_LIMIT_EXCEEDED', counter: 'max_fields_per_event',
    observed: 4, limit: 3, rule: 1, path: '$.value',
  });
});

test('CLI reads Telex from stdin or a file and writes only complete successful output', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'aes-cast-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('../bin/aes-cast.js', import.meta.url));
  const policyPath = join(directory, 'policy.json');
  const castPath = join(directory, 'cast.telex.aes');
  const original = jsonToTelex(invoice);
  const run = (args, input) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input, cwd: directory });

  await writeFile(policyPath, JSON.stringify({ rules: [inbound] }));
  const success = run([policyPath], original);
  assert.equal(success.status, 0, success.stderr);
  assert.equal(success.stdout, castTelex(original, { rules: [inbound] }));
  assert.equal(parseTelex(success.stdout).records.filter(event => event.kind === 'RadixLiteral').length, 2);

  const invalid = run([policyPath, '-'], jsonToTelex('{"invoice":{"lines":[{"price":"125.40"},{"price":"invalid"}]}}'));
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
  const { code, rule, path } = JSON.parse(invalid.stderr);
  assert.deepEqual({ code, rule, path }, {
    code: 'CAST_INVALID_DECIMAL', rule: 1, path: '$.invoice.lines[1].price',
  });

  await writeFile(castPath, success.stdout);
  await writeFile(policyPath, JSON.stringify({ rules: [outbound] }));
  const roundTrip = run([policyPath, castPath]);
  assert.equal(roundTrip.status, 0, roundTrip.stderr);
  assert.equal(roundTrip.stdout, original);

  const badUtf8 = run([policyPath], Buffer.from([0xc0, 0x80]));
  assert.equal(badUtf8.status, 1);
  assert.equal(badUtf8.stdout, '');
  assert.equal(JSON.parse(badUtf8.stderr).code, 'CAST_INVALID_UTF8');
});
