#!/usr/bin/env node
// Usage: json-aes [--records | --aeon] [--native | --root] [file]
// Reads JSON from `file` (or stdin) and writes canonical telex.aes to stdout.
// --records writes the portable AES records as JSON instead.
// --aeon writes canonical AEON source text instead.
import { readFileSync } from 'node:fs';
import { jsonToAes, encodeTelex, jsonToAeon, JsonAesError } from '../src/index.js';

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help')) {
  process.stdout.write('Usage: json-aes [--records | --aeon] [--native | --root] [file]\n');
  process.exit(0);
}
const asRecords = args.includes('--records');
const asAeon = args.includes('--aeon');
const file = args.find((arg) => !arg.startsWith('--'));

try {
  const bytes = readFileSync(file ?? 0);
  const options = { mapping: args.includes('--root') ? 'root' : 'native' };
  if (asRecords) {
    const records = jsonToAes(bytes, options);
    process.stdout.write(`${JSON.stringify(records, null, 2)}\n`);
  } else if (asAeon) {
    process.stdout.write(jsonToAeon(bytes, options));
  } else {
    process.stdout.write(encodeTelex(jsonToAes(bytes, options)));
  }
} catch (error) {
  if (error instanceof JsonAesError) {
    const where = error.line !== undefined ? `:${error.line}:${error.column}` : '';
    process.stderr.write(`${file ?? '<stdin>'}${where}: ${error.code}: ${error.message}\n`);
    process.exit(1);
  }
  throw error;
}
