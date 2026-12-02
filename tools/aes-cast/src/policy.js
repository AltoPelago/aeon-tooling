import { formatDatatypeDescriptor, parseDatatypeDescriptor, resolveAeonRadixBaseFromComponents } from '@altopelago/aeon-aes';
import { AesCastError } from './error.js';
import { compileSelector } from './select.js';

const scalarKinds = new Set([
  'StringLiteral', 'NumberLiteral', 'InfinityLiteral', 'NaNLiteral', 'NullLiteral',
  'BooleanLiteral', 'ToggleLiteral', 'HexLiteral', 'RadixLiteral', 'EncodingLiteral',
  'SymbolicLiteral', 'SansaAddressLiteral', 'DateLiteral', 'TimeLiteral',
  'DateTimeLiteral', 'WTCDateTimeLiteral',
]);
const policyFields = new Set(['rules']);
const ruleFields = new Set(['selector', 'fromKind', 'fromDatatype', 'conversion', 'toDatatype']);
const conversions = new Map([
  ['text-to-decimal', { fromKind: 'StringLiteral', toKind: 'RadixLiteral' }],
  ['decimal-to-text', { fromKind: 'RadixLiteral', toKind: 'StringLiteral' }],
]);
const decimalText = /^[+-]?[0-9]+(?:\.[0-9]+)?$/u;

export function compilePolicy(policy, limits) {
  if (!hasOnlyFields(policy, policyFields) || !Array.isArray(policy.rules)) {
    throw new AesCastError('CAST_INVALID_POLICY', 'Expected a JSON object with a rules array');
  }
  return Array.from(policy.rules, (entry, index) => compileRule(entry, index + 1, limits));
}

function compileRule(entry, rule, limits) {
  if (!hasOnlyFields(entry, ruleFields)) {
    throw new AesCastError('CAST_INVALID_RULE', 'Expected a rule object with supported fields', { rule });
  }
  const { selector, fromKind } = entry;
  if (!scalarKinds.has(fromKind)) {
    throw new AesCastError('CAST_INVALID_RULE', 'fromKind must name a supported scalar AES kind', { rule });
  }
  const conversion = conversions.get(entry.conversion);
  if (Object.hasOwn(entry, 'conversion') && !conversion) {
    throw new AesCastError('CAST_UNSUPPORTED_CONVERSION', 'Unknown cast conversion', { rule });
  }
  if (conversion && conversion.fromKind !== fromKind) {
    throw new AesCastError('CAST_INVALID_RULE', `The conversion requires fromKind ${conversion.fromKind}`, { rule });
  }
  if (!conversion && !Object.hasOwn(entry, 'toDatatype')) {
    throw new AesCastError('CAST_INVALID_RULE', 'Specify a conversion or a datatype action', { rule });
  }
  const fromDatatype = readDescriptor(entry, 'fromDatatype', rule, limits);
  const toDatatype = readDescriptor(entry, 'toDatatype', rule, limits);
  if (conversion) {
    const decimalDescriptor = conversion.toKind === 'RadixLiteral' ? toDatatype : fromDatatype;
    if (decimalDescriptor !== undefined && !isBase10(decimalDescriptor)) {
      throw new AesCastError('CAST_DECIMAL_DATATYPE', 'Decimal conversion requires an explicit base-10 radix datatype', { rule });
    }
  }
  return { rule, fromKind, conversion, fromDatatype, toDatatype, steps: compileSelector(selector, rule) };
}

function hasOnlyFields(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(field => fields.has(field));
}

function readDescriptor(entry, name, rule, limits) {
  if (!Object.hasOwn(entry, name)) return undefined;
  const text = entry[name];
  if (text === null) return null;
  try {
    if (typeof text !== 'string') throw new TypeError('Expected a descriptor string or null');
    return parseDatatypeDescriptor(text, { limits });
  } catch (cause) {
    throw new AesCastError('CAST_INVALID_DATATYPE', `Invalid ${name}: ${cause.message}`, { rule, cause });
  }
}

export function castEvent(event, { rule, fromKind, fromDatatype, conversion, toDatatype }, limits) {
  const context = { rule, path: event.path };
  if (event.kind !== fromKind) {
    throw new AesCastError('CAST_SOURCE_KIND', `Expected ${fromKind}, found ${event.kind}`, context);
  }
  const original = event.datatype === undefined ? null :
    { datatype: event.datatype, generics: event.generics, clarifiers: event.clarifiers };
  const originalText = descriptorText(original, limits);
  if (fromDatatype !== undefined && descriptorText(fromDatatype, limits) !== originalText) {
    throw new AesCastError('CAST_SOURCE_DATATYPE', 'Binding does not satisfy the datatype guard', context);
  }

  const target = toDatatype === undefined ? original : toDatatype;
  if (conversion) {
    const decimalDescriptor = conversion.toKind === 'RadixLiteral' ? target : original;
    if (!isBase10(decimalDescriptor)) {
      throw new AesCastError('CAST_DECIMAL_DATATYPE', 'Decimal conversion requires an explicit base-10 radix datatype', context);
    }
    if (decimalText.exec(event.value)?.[0] !== event.value) {
      throw new AesCastError('CAST_INVALID_DECIMAL', 'Expected exact decimal text with digits and an optional sign and fractional part', context);
    }
  }

  if (!conversion && descriptorText(target, limits) === originalText) return event;
  const { datatype, generics, clarifiers, origin, span, ...derived } = event;
  derived.kind = conversion?.toKind ?? event.kind;
  return target === null ? derived : { ...derived, ...structuredClone(target) };
}

function descriptorText(descriptor, limits) {
  return descriptor === null ? null : formatDatatypeDescriptor(descriptor, { limits });
}

function isBase10(descriptor) {
  if (!descriptor || descriptor.generics.length ||
      (descriptor.datatype === 'decimal' && descriptor.clarifiers.length)) return false;
  const base = resolveAeonRadixBaseFromComponents(descriptor.datatype, descriptor.clarifiers);
  return base.kind === 'base' && base.base === 10;
}
