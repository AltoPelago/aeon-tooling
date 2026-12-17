import { ProjectionError } from './contract.js';
import { recordKey, recordPath, renderTrimtick } from './render.js';

const modeHeader = '$.["aeon:mode"]';
// Reserved datatype names used by AEON Core 0.18.2. Core validates the
// inferred descriptor against the emitted literal and mode.
const reserved = new Set([
  'number', 'n', 'int', 'int8', 'int16', 'int32', 'int64', 'uint', 'uint8', 'uint16', 'uint32', 'uint64',
  'float', 'float32', 'float64', 'infinity', 'nan', 'string', 'trimtick', 'prose', 'boolean', 'bool',
  'toggle', 'symbol', 'hex', 'radix', 'decimal', 'radix2', 'radix6', 'radix8', 'radix12', 'radix16',
  'encoding', 'base64', 'embed', 'inline', 'date', 'time', 'datetime', 'wtc', 'sep', 'kadot', 'sansa',
  'tuple', 'triple', 'list', 'object', 'obj', 'envelope', 'o', 'node', 'null',
]);
const inferred = new Map([
  ['NumberLiteral', 'number'], ['InfinityLiteral', 'infinity'], ['NaNLiteral', 'nan'],
  ['StringLiteral', 'string'], ['BooleanLiteral', 'boolean'], ['ToggleLiteral', 'toggle'],
  ['NullLiteral', 'null'], ['HexLiteral', 'hex'], ['RadixLiteral', 'radix'],
  ['EncodingLiteral', 'encoding'], ['SeparatorLiteral', 'sep'], ['SymbolicLiteral', 'symbol'],
  ['SansaAddressLiteral', 'sansa'], ['DateLiteral', 'date'], ['TimeLiteral', 'time'],
  ['DateTimeLiteral', 'datetime'], ['WTCDateTimeLiteral', 'wtc'], ['ObjectNode', 'object'],
  ['ListNode', 'list'], ['TupleLiteral', 'tuple'], ['NodeLiteral', 'node'],
]);

function referenceTargets(records) {
  const byPath = new Map();
  for (const record of records) {
    const path = recordPath(record);
    if (record.path !== undefined || !byPath.has(path)) byPath.set(path, record);
  }
  const cache = new Map();
  return function target(record) {
    let current = record;
    const chain = new Set();
    while (current?.kind === 'CloneReference' || current?.kind === 'PointerReference') {
      if (cache.has(current)) {
        current = cache.get(current);
        break;
      }
      if (chain.has(current)) {
        current = undefined;
        break;
      }
      chain.add(current);
      current = byPath.get(current.value);
    }
    for (const reference of chain) cache.set(reference, current);
    return current;
  };
}

function trimtickTargets(records) {
  const targets = referenceTargets(records);
  const trimticks = new Map();
  for (const claim of records) {
    if (!isTrimtickType(claim.datatype)) continue;
    const target = targets(claim);
    if (target?.kind === 'StringLiteral') trimticks.set(recordKey(target), target);
  }
  return trimticks;
}

export function portableTrimticks(records) {
  const trimticks = new Map();
  for (const [key, target] of trimtickTargets(records)) {
    const literal = renderTrimtick(target.value);
    if (literal === undefined) {
      throw new ProjectionError('PROJECT_UNREPRESENTABLE', 'String cannot be represented with its trimtick datatype', {
        path: recordPath(target),
      });
    }
    trimticks.set(key, literal);
  }
  return trimticks;
}

export function transformRecords(records, trimtickKeys, mode, contract) {
  let projected = records;
  const trimticks = new Map();
  const requiredTrimticks = contract.line_normalised && trimtickKeys.size > 0
    ? trimtickTargets(records) : new Map();
  if (contract.target_mode !== null) {
    mode = contract.target_mode;
    projected = setMode(projected, mode);
  }
  projected = projected.map(record => {
    if (record.kind !== 'StringLiteral') return record;
    const value = contract.line_normalised ? record.value.replace(/\r\n?/gu, '\n') : record.value;
    const key = recordKey(record);
    if (trimtickKeys.has(key)) {
      const literal = renderTrimtick(value);
      if (literal !== undefined) {
        trimticks.set(key, literal);
      } else if (value === record.value || requiredTrimticks.has(key)) {
        throw new ProjectionError('PROJECT_UNREPRESENTABLE', 'String cannot be represented with its trimtick form after projection', {
          option: contract.line_normalised ? 'line_normalised' : undefined,
          path: recordPath(record),
        });
      }
    }
    return value === record.value ? record : { ...record, value };
  });

  if (contract.target_mode !== null || contract.lossy) {
    projected = projected.map(record => projectDatatype(record, mode, contract));
  }
  return { records: projected, trimticks };
}

function setMode(records, mode) {
  let found = false;
  const output = records.map(record => {
    if (record.header !== modeHeader) return record;
    if (record.kind !== 'StringLiteral') {
      throw new ProjectionError('PROJECT_UNREPRESENTABLE', 'The header mode must be a string to project it', {
        option: 'target_mode',
        path: modeHeader,
      });
    }
    found = true;
    return { ...record, value: mode };
  });
  if (!found) output.unshift({ header: modeHeader, kind: 'StringLiteral', value: mode });
  return output;
}

function projectDatatype(record, mode, contract) {
  if (record.datatype !== undefined) {
    const customBase = !reserved.has(record.datatype);
    const customGeneric = record.generics.some(containsCustom);
    if (customBase || customGeneric) {
      if (contract.lossy) {
        if (!customBase) return { ...record, generics: [] };
        const { datatype, generics, clarifiers, ...untyped } = record;
        return untyped;
      } else if (mode === 'strict') {
        throw new ProjectionError('PROJECT_CUSTOM_DATATYPE', 'Strict projection requires reserved datatypes throughout the descriptor', {
          option: 'target_mode',
          path: recordPath(record),
        });
      }
    }
  }
  return record;
}

export function inferDatatypes(records, trimticks, paths, option) {
  const target = referenceTargets(records);
  return records.map(record => {
    if (!paths.has(record.path) || record.datatype !== undefined) return record;
    const value = target(record);
    const datatype = value && (trimticks.has(recordKey(value)) ? 'trimtick' : inferred.get(value.kind));
    if (!datatype) {
      throw new ProjectionError('PROJECT_UNREPRESENTABLE', 'Cannot infer a reserved datatype for this value', {
        option, path: record.path,
      });
    }
    return { ...record, datatype, generics: [], clarifiers: [] };
  });
}

function containsCustom(descriptor) {
  return !reserved.has(descriptor.datatype) || descriptor.generics.some(containsCustom);
}

function isTrimtickType(datatype) {
  return datatype === 'trimtick' || datatype === 'prose';
}
