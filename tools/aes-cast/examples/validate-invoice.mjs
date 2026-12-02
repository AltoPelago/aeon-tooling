import { readFileSync } from 'node:fs';
import { parseSchemaSource, validateTelexRecords } from '@altopelago/aeos-core';
import { jsonToAes } from '../../../converters/format-adapters/json-core/src/index.js';
import { castAes } from '../src/index.js';

const source = readFileSync(new URL('./invoice.json', import.meta.url));
const policy = JSON.parse(readFileSync(new URL('./invoice-inbound.json', import.meta.url), 'utf8'));
const schema = parseSchemaSource(readFileSync(new URL('./invoice.aeos', import.meta.url), 'utf8'));

const imported = jsonToAes(source);
const cast = castAes(imported, policy);
const validation = validateTelexRecords(cast, schema);

const pricePath = '$.[""].invoice.lines[0].price';
console.log('Imported price', imported.find(event => event.path === pricePath));
console.log('Cast price', cast.find(event => event.path === pricePath));
if (validation.ok) {
  console.log('AEOS validation passed');
} else {
  console.error('AEOS validation failed', validation.errors);
  process.exitCode = 1;
}
