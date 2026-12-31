import { isDeepStrictEqual } from 'node:util';
import { compile } from '@altopelago/aeon-core';
import { canonicalize } from '@altopelago/aeon-canonical';
import {
  adaptTypeScriptAssignmentEventsToPortableAes, AEON_DOCUMENT_PROJECTION, assertDatatypeDescriptor,
  COMPLETE_AES_PROFILE, DEFAULT_TELEX_LIMITS, extractMode, formatDatatypeDescriptor, formatPath, parseTelex,
  CANONICAL_HEADER_MAPPING_REVISION,
  validateHeaderCutoverRecords, validateTelexRecords,
} from '@altopelago/aeon-aes';
import { tokenize } from '@altopelago/aeon-lexer';
import { parse } from '@altopelago/aeon-parser';
import { normalizeProjectionContract, ProjectionError } from './contract.js';
import { assertHeaderOrder, minimise, recordKey, recordPath, renderRecords } from './render.js';
import { inferDatatypes, portableTrimticks, transformRecords } from './transform.js';

export { encodeProjectionContract, normalizeProjectionContract, ProjectionError } from './contract.js';

// Projection v1 preserves trimtick strings and the historical header plane.
const grammar = { target: 'legacy' };
const coreOptions = { ...grammar, emitAnnotations: false };
const inputError = 'PROJECT_INVALID_INPUT';
const outputError = 'PROJECT_UNREPRESENTABLE';
const canonicalMapping = {
  inputMappingRevision: CANONICAL_HEADER_MAPPING_REVISION,
  routeMappingRevision: CANONICAL_HEADER_MAPPING_REVISION,
};
const legacyHeaderRoot = /^\$\.\[("(?:\\.|[^"\\])*")\]/u;
const defaultRecords = readSource(canonicalize('', grammar).text, outputError).records;

export function projectAeon(source, options) {
  return projectSource(source, normalizeProjectionContract(options));
}

/** Project complete portable AES event objects, including the optional header plane. */
export function projectAes(records, options, inputContext) {
  const contract = normalizeProjectionContract(options);
  if (!Array.isArray(records)) {
    throw new ProjectionError(inputError, 'Expected an array of portable AES record objects');
  }
  if (records.length > DEFAULT_TELEX_LIMITS.maxEvents) {
    throw new ProjectionError(inputError, `AES event count exceeds ${DEFAULT_TELEX_LIMITS.maxEvents}`);
  }
  let hasHeader = false;
  for (const record of records) {
    if (!record || typeof record !== 'object' ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(record))) {
      throw new ProjectionError(inputError, 'Expected an array of portable AES record objects');
    }
    hasHeader ||= Object.hasOwn(record, 'header');
    // The stream validator collects further diagnostics after a bad descriptor.
    // Bound native descriptors before that secondary traversal can inspect them.
    if (['datatype', 'generics', 'clarifiers'].every(field => Object.hasOwn(record, field))) {
      const { datatype, generics, clarifiers } = record;
      try {
        assertDatatypeDescriptor({ datatype, generics, clarifiers });
      } catch (cause) {
        throw new ProjectionError(inputError, cause.message, { cause, path: recordPath(record) });
      }
    }
  }
  requireCanonicalMapping(hasHeader, inputContext);
  validatePortable(records, hasHeader ? AEON_DOCUMENT_PROJECTION : null);
  return projectPortable(records, hasHeader, contract);
}

export function projectTelex(source, options, inputContext) {
  const contract = normalizeProjectionContract(options);
  checkText(source);
  let parsed;
  try {
    parsed = parseTelex(source);
  } catch (cause) {
    throw diagnosticError(inputError, cause);
  }
  if (parsed.profile !== COMPLETE_AES_PROFILE) {
    throw new ProjectionError('PROJECT_UNSUPPORTED_PROFILE', 'Projection requires complete AES');
  }
  const hasHeader = parsed.records.some(record => record.header !== undefined);
  requireCanonicalMapping(hasHeader, inputContext);
  validatePortable(parsed.records, parsed.projection);
  return projectPortable(parsed.records, hasHeader, contract);
}

function requireCanonicalMapping(hasHeader, context) {
  if (!hasHeader) return;
  const revision = context?.inputMappingRevision;
  if (revision == null) {
    throw new ProjectionError('PROJECT_MAPPING_REQUIRED',
      'Header-bearing portable input requires a trusted mapping revision');
  }
  if (revision !== CANONICAL_HEADER_MAPPING_REVISION) {
    throw new ProjectionError('PROJECT_UNSUPPORTED_MAPPING',
      'Only the canonical v1 header mapping is supported');
  }
}

function validatePortable(records, projection) {
  // Body-only diagnostics retain the original path-bearing AES envelope.
  if (projection === null) {
    const { valid, diagnostics } = validateTelexRecords(records, { profile: COMPLETE_AES_PROFILE });
    if (!valid) throw diagnosticError(inputError, diagnostics[0]);
  }
  try {
    validateHeaderCutoverRecords(records, canonicalMapping, { profile: COMPLETE_AES_PROFILE, projection });
  } catch (cause) {
    throw diagnosticError(inputError, cause);
  }
  if (projection === AEON_DOCUMENT_PROJECTION) assertHeaderOrder(records);
}

function projectPortable(records, hasHeader, contract) {
  const trimticks = portableTrimticks(records);
  let source = renderRecords(records, { hasHeader, trimticks });
  let compiled;
  try {
    compiled = readSource(source, inputError);
  } catch (error) {
    if (error.cause?.code === 'SELF_REFERENCE') throw diagnosticError(outputError, error.cause);
    if (error.cause?.code !== 'FORWARD_REFERENCE') throw error;
    source = renderRecords(records, { hasHeader, trimticks, repairReferenceOrder: true });
    try {
      compiled = readSource(source, inputError);
    } catch (retryError) {
      const code = retryError.cause?.code;
      if (code === 'FORWARD_REFERENCE' || code === 'SELF_REFERENCE') {
        throw diagnosticError(outputError, retryError.cause);
      }
      throw retryError;
    }
  }
  assertRecords(records, compiled.records, inputError);
  return projectSource(source, contract, compiled);
}

function projectSource(source, contract, compiled) {
  const { ordered, minimised, line_normalised, target_mode, lossy } = contract;
  if (!ordered && !minimised && !line_normalised && target_mode === null && !lossy) {
    if (!compiled) compileSource(source, inputError);
    const text = canonicalSource(source);
    compileSource(text, outputError);
    return text;
  }

  const { header, records } = compiled ?? readSource(source, inputError);
  const { document } = parse(tokenize(source).tokens);
  const mode = extractMode(header ?? null);
  const input = header ? records : [...defaultRecords, ...records];
  let { records: projected, trimticks } = transformRecords(input, collectTrimticks(document), mode, contract);
  const option = target_mode !== null ? 'target_mode'
    : line_normalised ? 'line_normalised'
    : lossy ? 'lossy'
    : minimised ? 'minimised' : 'ordered';
  const render = records => renderRecords(records, { hasHeader: true, trimticks });
  let text = render(projected);
  if ((target_mode !== null || lossy) && (target_mode ?? mode) !== 'transport') {
    // Core checks named events first and can then require datatypes on their
    // annotations. The pinned validator traverses annotation trees in one pass.
    for (let pass = 0; pass < 2; pass += 1) {
      const { errors } = compile(text, { ...coreOptions, recovery: true });
      const paths = new Set(errors.filter(error => error.code === 'UNTYPED_VALUE_IN_STRICT_MODE' ||
        error.code === 'UNTYPED_TOGGLE_LITERAL').map(error => error.path));
      if (!paths.size) break;
      projected = inferDatatypes(projected, trimticks, paths, option);
      text = render(projected);
    }
  }
  if (ordered) {
    // Use Canonical AEON's ordering plan with the projected payloads. Its
    // independent formatting choices never substitute for the projected values.
    const canonical = readSource(canonicalSource(text, 'ordered'), outputError, 'ordered');
    const originals = new Map(projected.map(record => [recordKey(record), record]));
    const sorted = canonical.records.map(record => originals.get(recordKey(record)));
    if (sorted.length !== originals.size || sorted.includes(undefined)) {
      throw new ProjectionError(outputError, 'Canonical ordering changed the set of AES paths', { option: 'ordered' });
    }
    text = render(sorted);
  }
  if (minimised) text = minimise(text);
  const output = readSource(text, outputError, option);
  assertRecords(projected, output.records, outputError, option);
  return text;
}

function canonicalSource(source, option) {
  const { text, errors } = canonicalize(source, grammar);
  if (errors.length) throw diagnosticError(outputError, errors[0], option);
  return text;
}

function compileSource(source, code, option) {
  checkText(source, code);
  const compiled = compile(source, coreOptions);
  if (compiled.errors.length) throw diagnosticError(code, compiled.errors[0], option);
  return compiled;
}

function readSource(source, code, option) {
  const compiled = compileSource(source, code, option);
  try {
    const { events: legacyRecords } = adaptTypeScriptAssignmentEventsToPortableAes(compiled.events, {
      includeHeaders: true,
      headerFieldNames: new Set(compiled.header?.fields.keys()),
    });
    // Core has already validated this source. Remap its header records without
    // imposing the portable Telex size limits on the source-only entry point.
    const records = legacyRecords.map(reviseCompiledHeader);
    return { header: compiled.header, records };
  } catch (cause) {
    throw diagnosticError(code, cause, option);
  }
}

function reviseCompiledHeader(record) {
  if (record.header === undefined) return record;
  const match = legacyHeaderRoot.exec(record.header);
  if (match === null) throw new Error('Core produced a header without a synthetic root');
  const key = JSON.parse(match[1]);
  if (typeof key !== 'string' || !key.startsWith('aeon:')) {
    throw new Error('Core produced an invalid synthetic header root');
  }
  const member = key.slice('aeon:'.length);
  return {
    ...record,
    header: '$' + formatPath({ segments: [{ type: 'member', key: member }] }) +
      record.header.slice(match[0].length),
    ...(record.kind === 'NodeLiteral' && match[0].length === record.header.length ? { tag: member } : {}),
  };
}

function checkText(source, code = inputError) {
  if (typeof source !== 'string' || !source.isWellFormed()) {
    throw new ProjectionError(code, 'Expected text containing only Unicode scalar values');
  }
}

function collectTrimticks(document) {
  const keys = new Set();
  function memberKey(key) {
    return formatPath({ segments: [{ type: 'member', key }] });
  }
  function walkHead(head, path) {
    for (const { entries } of head.attributes ?? []) {
      for (const [key, entry] of entries) {
        walkBinding(entry, path + '.@' + memberKey(key));
      }
    }
  }
  function walkBinding(binding, path) {
    walkHead(binding, path);
    walkValue(binding.value, path);
  }
  function walkValue(value, path) {
    walkHead(value, path);
    if (value.type === 'StringLiteral' && value.trimticks) keys.add(path);
    else if (value.type === 'TypedValue') walkValue(value.value, path);
    else if (value.type === 'ObjectNode') {
      for (const binding of value.bindings) walkBinding(binding, path + memberKey(binding.key));
    } else {
      const children = value.children ?? value.elements ?? [];
      children.forEach((child, index) => walkValue(child, `${path}[${index}]`));
    }
  }
  for (const binding of document.header?.bindings ?? []) {
    walkBinding(binding, 'header:$' + memberKey(binding.key));
  }
  for (const binding of document.bindings) {
    walkBinding(binding, 'body:$' + memberKey(binding.key));
  }
  return keys;
}

function assertRecords(expected, actual, code, option) {
  const regenerated = new Map(actual.map(record => [recordKey(record), comparablePayload(record)]));
  for (const record of expected) {
    if (!isDeepStrictEqual(comparablePayload(record), regenerated.get(recordKey(record)))) {
      throw new ProjectionError(code, 'Recompiling the projection changed an AES record', {
        option, path: recordPath(record),
      });
    }
  }
  if (expected.length !== actual.length) {
    throw new ProjectionError(code, 'Recompiling the projection changed the number of AES records', { option });
  }
}

function comparablePayload(record) {
  const { origin, span, datatype, generics, clarifiers, ...payload } = record;
  // Compare the portable descriptor content independently of JS object prototypes.
  return datatype === undefined ? payload : {
    ...payload, datatype: formatDatatypeDescriptor({ datatype, generics, clarifiers }),
  };
}

function diagnosticError(code, cause, option) {
  return new ProjectionError(code, cause.message, { cause, option, path: cause.path ?? cause.sourcePath });
}
