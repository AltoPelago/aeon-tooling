import { COMPLETE_AES_PROFILE, encodeTelex, parseTelex, validateTelexRecords } from '@altopelago/aeon-aes';
import { AesCastError } from './error.js';
import { castEvent, compilePolicy } from './policy.js';
import { indexEvents, selectEvents } from './select.js';

export { AesCastError } from './error.js';

/**
 * Apply a policy to complete body-only portable AES records.
 * Returns a new array and treats the input records as read-only.
 */
export function castAes(records, policy) {
  const rules = compilePolicy(policy);
  if (!Array.isArray(records) || records.some(record => record instanceof Map)) {
    throw new AesCastError('CAST_INVALID_INPUT', 'Expected an array of portable AES event objects');
  }
  validateRecords(records, 'CAST_INVALID_INPUT');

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
  const output = records.map(event => {
    const rule = selected.get(event.path);
    return rule ? castEvent(event, rule) : event;
  });
  validateRecords(output, 'CAST_INVALID_OUTPUT', selected);
  return output;
}

/** Decode Telex, apply a casting policy and encode the validated result. */
export function castTelex(source, policy) {
  let parsed;
  try {
    parsed = parseTelex(source);
  } catch (cause) {
    throw new AesCastError('CAST_INVALID_INPUT', cause.message, { detailCode: cause.code, line: cause.line, cause });
  }
  if (parsed.profile !== COMPLETE_AES_PROFILE || parsed.projection !== null) {
    throw new AesCastError('CAST_UNSUPPORTED_PROFILE', 'Casting requires complete, body-only AES');
  }
  const records = castAes(parsed.records, policy);
  try {
    return encodeTelex(records, parsed.profileExplicit ? { profile: COMPLETE_AES_PROFILE } : {});
  } catch (cause) {
    throw new AesCastError('CAST_INVALID_OUTPUT', cause.message, { detailCode: cause.code, cause });
  }
}

function validateRecords(records, code, selected) {
  const result = validateTelexRecords(records, { profile: COMPLETE_AES_PROFILE, projection: null });
  if (!result.valid) {
    const { code: detailCode, message, path, record } = result.diagnostics[0];
    throw new AesCastError(code, message, { detailCode, record, path, rule: selected?.get(path)?.rule });
  }
}
