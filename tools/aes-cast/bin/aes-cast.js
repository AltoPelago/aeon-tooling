#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { DEFAULT_TELEX_LIMITS } from '@altopelago/aeon-aes';
import { AesCastError, castTelex } from '../src/index.js';

const usage = 'Usage: aes-cast <policy.json> [input.telex.aes|-]';
const args = process.argv.slice(2);

try {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    process.stdout.write(usage + '\n');
  } else {
    if (args.length < 1 || args.length > 2) throw new AesCastError('CAST_USAGE', usage);
    const [policyPath, inputPath = '-'] = args;
    const policyText = await readUtf8(createReadStream(policyPath), 'Policy');
    let policy;
    try {
      policy = JSON.parse(policyText);
    } catch {
      throw new AesCastError('CAST_INVALID_POLICY', 'Policy file must contain valid JSON');
    }
    const input = inputPath === '-' ? process.stdin : createReadStream(inputPath);
    const source = await readUtf8(input, 'Telex input');
    process.stdout.write(castTelex(source, policy));
  }
} catch (error) {
  const { code = 'CAST_IO_ERROR', message, detailCode, rule, firstRule, path, record, line,
    field, counter, observed, limit } = error;
  process.stderr.write(JSON.stringify({
    code, message, detailCode, rule, firstRule, path, record, line, field, counter, observed, limit,
  }) + '\n');
  process.exitCode = code === 'CAST_USAGE' ? 2 : 1;
}

async function readUtf8(stream, label) {
  const limit = DEFAULT_TELEX_LIMITS.maxInputBytes;
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new AesCastError('CAST_INPUT_LIMIT', label + ' exceeds ' + limit + ' bytes');
    chunks.push(chunk);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, size));
  } catch {
    throw new AesCastError('CAST_INVALID_UTF8', label + ' must be valid UTF-8');
  }
}
