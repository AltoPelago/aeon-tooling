import {
  COMPLETE_AES_PROFILE, encodeTelex, formatDatatypeDescriptor, normalizeTelexLimits, parseTelex, validateTelexRecords,
} from '@altopelago/aeon-aes';
import { AesCastError } from './error.js';
import { castEvent, compilePolicy } from './policy.js';
import { indexEvents, selectEvents } from './select.js';

export { AesCastError } from './error.js';

const quotedMember = /\["(?:[^"\\]|\\.)*"\]/gu;

/**
 * Apply a policy to complete body-only portable AES records.
 * Returns a new array and treats the input records as read-only.
 */
export function castAes(records, policy, options = {}) {
  return castRecords(records, policy, readLimits(options)).records;
}

function castRecords(records, policy, limits, checkOutput) {
  const rules = compilePolicy(policy, limits);
  if (Array.isArray(records) && records.length > limits.maxEvents) {
    throw new AesCastError('CAST_INVALID_INPUT', 'AES event count exceeds the configured limit', {
      detailCode: 'AES_LIMIT_EXCEEDED', counter: 'max_events', observed: records.length, limit: limits.maxEvents,
    });
  }
  if (!Array.isArray(records) || records.some(record => record instanceof Map)) {
    throw new AesCastError('CAST_INVALID_INPUT', 'Expected an array of portable AES event objects');
  }
  validateRecords(records, 'CAST_INVALID_INPUT', limits);
  checkUnicode(records);

  const index = indexEvents(records, rules.some(({ steps }) => steps.includes(null)));
  const selected = new Map();
  for (const rule of rules) {
    for (const event of selectEvents(rule.steps, index, rule.rule)) {
      if (selected.has(event.path)) {
        throw new AesCastError('CAST_RULE_CONFLICT', 'More than one casting rule selects this binding', {
          rule: rule.rule, path: event.path, firstRule: selected.get(event.path).rule,
        });
      }
      selected.set(event.path, rule);
    }
  }
  const output = [];
  for (const event of records) {
    const rule = selected.get(event.path);
    const derived = rule ? castEvent(event, rule, limits) : event;
    checkOutput?.(derived, rule?.rule);
    output.push(derived);
  }
  validateRecords(output, 'CAST_INVALID_OUTPUT', limits, selected);
  return { records: output, selected };
}

/** Decode Telex, apply a casting policy and encode the validated result. */
export function castTelex(source, policy, options = {}) {
  const limits = readLimits(options);
  let parsed;
  try {
    parsed = parseTelex(source, { limits });
  } catch (cause) {
    throw telexError('CAST_INVALID_INPUT', cause);
  }
  if (parsed.profile !== COMPLETE_AES_PROFILE || parsed.projection !== null) {
    throw new AesCastError('CAST_UNSUPPORTED_PROFILE', 'Casting requires complete, body-only AES');
  }
  const profile = parsed.profileExplicit ? COMPLETE_AES_PROFILE : undefined;
  const { records, selected } = castRecords(parsed.records, policy, limits, telexOutputCheck(limits, profile));
  try {
    return encodeTelex(records, { limits, profile });
  } catch (cause) {
    const path = pathAtTelexLine(records, profile, cause.line);
    throw telexError('CAST_INVALID_OUTPUT', cause, { path, rule: selected.get(path)?.rule });
  }
}

function readLimits(options) {
  try {
    return normalizeTelexLimits(options);
  } catch (cause) {
    throw new AesCastError('CAST_INVALID_LIMITS', cause.message, { cause });
  }
}

function validateRecords(records, code, limits, selected) {
  const result = validateTelexRecords(records, { limits, profile: COMPLETE_AES_PROFILE, projection: null });
  if (!result.valid) {
    const { code: detailCode, message, path, record, field, counter, observed, limit } = result.diagnostics[0];
    throw new AesCastError(code, message, {
      detailCode, record, path, field, counter, observed, limit, rule: selected?.get(path)?.rule,
    });
  }
}

function checkUnicode(records) {
  for (const [record, event] of records.entries()) {
    for (const field of ['value', 'identity']) {
      if (event[field] !== undefined && !event[field].isWellFormed()) {
        throw invalidUnicode(event.path, record, field);
      }
    }
    if (event.path.includes('\\u')) {
      for (const [member] of event.path.matchAll(quotedMember)) {
        if (!JSON.parse(member.slice(1, -1)).isWellFormed()) {
          throw invalidUnicode(event.path, record, 'path');
        }
      }
    }
  }
}

function invalidUnicode(path, record, field) {
  return new AesCastError('CAST_INVALID_INPUT', 'AES text must contain only Unicode scalar values', {
    detailCode: 'AES_INVALID_UNICODE_SCALAR', path, record, field,
  });
}

function telexOutputCheck(limits, profile) {
  const limit = limits.maxDecodedPayloadBytes;
  let observed = profile === undefined ? 0 : Buffer.byteLength(profile);
  return (event, rule) => {
    // Telex counts the compact datatype once in place of its three logical fields.
    const { datatype, generics, clarifiers, ...fields } = event;
    const values = Object.values(fields);
    const fieldCount = values.length + Number(datatype !== undefined);
    if (fieldCount > limits.maxFieldsPerEvent) {
      throw new AesCastError('CAST_INVALID_OUTPUT', 'Telex field count exceeds the configured limit', {
        detailCode: 'TELEX_LIMIT_EXCEEDED', counter: 'max_fields_per_event', observed: fieldCount,
        limit: limits.maxFieldsPerEvent, path: event.path, rule,
      });
    }
    for (const value of values) observed += Buffer.byteLength(value);
    if (datatype !== undefined) {
      observed += Buffer.byteLength(formatDatatypeDescriptor({ datatype, generics, clarifiers }, limits));
    }
    if (observed > limit) {
      throw new AesCastError('CAST_INVALID_OUTPUT', 'Telex decoded payload exceeds the configured limit', {
        detailCode: 'TELEX_LIMIT_EXCEEDED', counter: 'max_decoded_payload_bytes', observed, limit,
        path: event.path, rule,
      });
    }
  };
}

function pathAtTelexLine(records, profile, line) {
  // The canonical encoder emits a preamble, optional profile, and a blank line
  // before record stanzas. Each datatype's three logical fields use one line.
  let start = profile === undefined ? 3 : 4;
  if (line === undefined || line < start) return undefined;
  for (const event of records) {
    const end = start + Object.keys(event).length - (event.datatype === undefined ? 0 : 2);
    if (line < end) return line >= start ? event.path : undefined;
    start = end + 1;
  }
}

function telexError(code, cause, context = {}) {
  const { code: detailCode, line, counter, observed, limit } = cause;
  return new AesCastError(code, cause.message, { detailCode, line, counter, observed, limit, cause, ...context });
}
