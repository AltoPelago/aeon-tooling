#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { parseArgs } from 'node:util';
import { DEFAULT_TELEX_LIMITS, CANONICAL_HEADER_MAPPING_REVISION } from '@altopelago/aeon-aes';
import { normalizeProjectionContract, projectAeon, projectTelex, ProjectionError } from '../src/index.js';

const usage = `Usage: aeon-project [options] [input|-]

  --from aeon|telex              Input format (default: aeon)
  --header-mapping-revision SHA   Trusted mapping for Telex document headers
  --ordered                      Apply reference-safe key ordering
  --minimised                    Remove optional whitespace
  --line-normalised              Normalize decoded string newlines to LF
  --target-mode transport|custom|strict
                                 Set the output document mode
  --lossy                        Discard custom datatype claims
  -h, --help                     Show usage
`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: 'string', default: 'aeon' },
      'header-mapping-revision': { type: 'string' },
      ordered: { type: 'boolean' },
      minimised: { type: 'boolean' },
      'line-normalised': { type: 'boolean' },
      'target-mode': { type: 'string' },
      lossy: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(usage);
  } else {
    if (positionals.length > 1 || !['aeon', 'telex'].includes(values.from)) {
      throw new ProjectionError('PROJECT_USAGE', usage.trimEnd());
    }
    const contract = normalizeProjectionContract({
      version: 1,
      ordered: values.ordered ?? false,
      minimised: values.minimised ?? false,
      line_normalised: values['line-normalised'] ?? false,
      target_mode: values['target-mode'] ?? null,
      lossy: values.lossy ?? false,
    });
    const [path = '-'] = positionals;
    const source = await readInput(path === '-' ? process.stdin : createReadStream(path));
    if (values.from === 'aeon' && values['header-mapping-revision'] !== undefined) {
      throw new ProjectionError('PROJECT_USAGE', '--header-mapping-revision requires --from telex');
    }
    if (values.from === 'telex' && values['header-mapping-revision'] !== undefined &&
        values['header-mapping-revision'] !== CANONICAL_HEADER_MAPPING_REVISION) {
      throw new ProjectionError('PROJECT_UNSUPPORTED_MAPPING', 'Only the canonical v1 header mapping is supported');
    }
    process.stdout.write(values.from === 'telex'
      ? projectTelex(source, contract, { inputMappingRevision: values['header-mapping-revision'] })
      : projectAeon(source, contract));
  }
} catch (error) {
  const { message, option, path, cause } = error;
  const usageError = error.code === 'PROJECT_USAGE' || error.code?.startsWith('ERR_PARSE_ARGS_');
  const code = usageError ? 'PROJECT_USAGE' : error.code ?? 'PROJECT_IO_ERROR';
  process.stderr.write(JSON.stringify({
    code, message, option, path, detailCode: cause?.code, line: cause?.line ?? cause?.span?.start?.line,
  }) + '\n');
  process.exitCode = usageError ? 2 : 1;
}

async function readInput(stream) {
  const limit = DEFAULT_TELEX_LIMITS.maxInputBytes;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > limit) throw new ProjectionError('PROJECT_INPUT_LIMIT', `Input exceeds ${limit} bytes`);
    chunks.push(decode(chunk, { stream: true }));
  }
  chunks.push(decode());
  return chunks.join('');

  function decode(chunk, options) {
    try {
      return decoder.decode(chunk, options);
    } catch (cause) {
      throw new ProjectionError('PROJECT_INVALID_INPUT', 'Input must be valid UTF-8', { cause });
    }
  }
}
