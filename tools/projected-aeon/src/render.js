import { formatDatatypeDescriptor } from '@altopelago/aeon-aes';
import { tokenize } from '@altopelago/aeon-lexer';
import { applyTrimticks } from '@altopelago/aeon-parser';
import { ProjectionError } from './contract.js';
import { orderBodyReferences } from './reference-order.js';

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const member = String.raw`(?:[A-Za-z_][A-Za-z0-9_]*|\["(?:[^"\\]|\\.)*"\])`;
// A complete segment consumes quoted keys whole, including dots and brackets.
const pathSegment = new RegExp(String.raw`(\.@\.|\.)(${member})|\[([0-9]+)\]`, 'gu');
const characterEscapes = { '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' };
const nullSentinels = new Set(['none', 'notSet', 'notApplicable', 'tombstone']);

export function recordPath(record) {
  return record.path ?? record.header;
}

export function recordKey(record) {
  return (record.header === undefined ? 'body:' : 'header:') + recordPath(record);
}

function splitPath(path) {
  let last;
  let depth = 0;
  for (const match of path.matchAll(pathSegment)) {
    last = match;
    depth += 1;
  }
  if (!last || last.index + last[0].length !== path.length) {
    throw renderError(path, 'Invalid AEON path');
  }
  const [, prefix, key, index] = last;
  return {
    parent: path.slice(0, last.index),
    depth,
    position: index === undefined ? undefined : Number(index),
    attribute: prefix === '.@.',
    key: key?.startsWith('[') ? JSON.parse(key.slice(1, -1)) : key,
  };
}

// AES 0.20 validates parents across the whole plane. Check the active
// ancestry too, before rendering can regroup an invalid portable sequence.
export function assertHeaderOrder(records) {
  const open = [];
  for (const { header } of records) {
    if (header === undefined) break;
    const node = splitPath(header);
    const owner = open[node.depth - 2];
    const previous = open[node.depth - 1];
    if (node.depth > 1 && (owner?.path !== node.parent ||
        (node.attribute && previous && !previous.attribute) ||
        (node.position !== undefined && previous?.position !== undefined && node.position <= previous.position))) {
      const cause = { code: 'AES_HEADER_ORDER', path: header, message: 'Header records must follow depth-first preorder' };
      throw new ProjectionError('PROJECT_INVALID_INPUT', cause.message, { cause, path: header });
    }
    open.length = node.depth - 1;
    open.push({ ...node, path: header });
  }
}

export function renderRecords(records, { hasHeader, trimticks, repairReferenceOrder = false }) {
  const header = [];
  const body = [];
  const nodes = new Map(records.map(record => [
    recordKey(record), { record, children: [], attributes: [], ...splitPath(recordPath(record)) },
  ]));
  for (const node of nodes.values()) {
    const { record, parent, position, attribute } = node;
    if (parent === '$') {
      node.siblings = record.header === undefined ? body : header;
      node.siblings.push(node);
      continue;
    }
    const parentKey = (record.header === undefined ? 'body:' : 'header:') + parent;
    const owner = nodes.get(parentKey);
    if (!owner) throw renderError(recordPath(record), 'Missing parent record');
    node.owner = owner;
    node.siblings = attribute ? owner.attributes : owner.children;
    if (position === undefined) node.siblings.push(node);
    else {
      if (!Number.isSafeInteger(position) || position >= records.length || owner.children[position] !== undefined) {
        throw renderError(recordPath(record), 'Invalid sequence index');
      }
      owner.children[position] = node;
    }
  }

  if (repairReferenceOrder) orderBodyReferences(nodes);

  const output = [];
  if (hasHeader) output.push('aeon:header = ' + object(header, 0));
  for (const node of body) output.push(render(node, 0));
  return output.length === 0 ? '' : output.join('\n') + '\n';

  function object(nodes, depth) {
    const inner = '  '.repeat(depth + 1);
    const outer = '  '.repeat(depth);
    return ['{', ...nodes.map(node => inner + render(node, depth + 1)), outer + '}'].join('\n');
  }

  function render(node, depth) {
    const { record, key, attributes, children } = node;
    const identity = record.identity === undefined ? '' : `\\${record.identity}\\`;
    const annotation = attributes.length ? `@{${attributes.map(child => render(child, depth)).join(', ')}}` : '';
    const { datatype: base, generics, clarifiers } = record;
    const datatype = base === undefined ? '' : ':' + formatDatatypeDescriptor({ datatype: base, generics, clarifiers });
    const head = identity + annotation + datatype;
    const named = (name) => identifier.test(name) && !(name === 'aeon' && head.startsWith(':'))
      ? name : quote(name);

    const items = () => {
      // Missing positions cannot be encoded without shifting the following children.
      const rendered = [];
      for (const child of children) {
        if (child === undefined) throw renderError(recordPath(record), 'Sequence indices must be consecutive');
        rendered.push(render(child, depth));
      }
      return rendered.join(', ');
    };
    if (record.kind === 'NodeLiteral') {
      if (key !== undefined && key !== record.tag) {
        throw renderError(recordPath(record), 'Intrinsic tag differs from its member key');
      }
      return `<${named(record.tag)}${head}${children.length ? `(${items()})` : ''}>`;
    }

    let value;
    switch (record.kind) {
      case 'ObjectNode': value = object(children, depth); break;
      case 'ListNode': value = `[${items()}]`; break;
      case 'TupleLiteral': value = `(${items()})`; break;
      case 'StringLiteral': value = trimticks.get(recordKey(record)) ?? quote(record.value); break;
      default: value = renderScalar(record);
    }
    const binding = (key === undefined ? '' : named(key)) + head;
    return key === undefined && !head ? value : binding + ' = ' + value;
  }
}

function renderScalar(record) {
  const { kind, value } = record;
  switch (kind) {
    case 'NumberLiteral':
    case 'InfinityLiteral':
    case 'NaNLiteral':
    case 'BooleanLiteral':
    case 'ToggleLiteral':
    case 'SansaAddressLiteral':
    case 'DateLiteral':
    case 'TimeLiteral':
    case 'DateTimeLiteral':
    case 'WTCDateTimeLiteral':
      return value;
    case 'HexLiteral': return '#' + value;
    case 'RadixLiteral': return '%' + value;
    case 'EncodingLiteral': return '&' + value;
    case 'SeparatorLiteral': return '^' + value;
    case 'NullLiteral': return '!' + (nullSentinels.has(value) ? value : quote(value));
    case 'SymbolicLiteral': return '|' + escapeText(value, '|') + '|';
    case 'CloneReference': return '~' + referencePath(value);
    case 'PointerReference': return '~>' + referencePath(value);
    default: throw renderError(recordPath(record), `Unsupported AES kind ${kind}`);
  }
}

function referencePath(path) {
  return path.slice(2).replace(/\["(?:[^"\\]|\\.)*"\]/gu, segment => `[${quote(JSON.parse(segment.slice(1, -1)))}]`);
}

function escapeText(value, delimiter) {
  return value.replace(/[\\\u0000-\u001f"'\x60|]/gu, character => {
    if (character === delimiter) return '\\' + character;
    return characterEscapes[character] ?? (character < ' '
      ? '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0') : character);
  });
}

function quote(value) {
  return '"' + escapeText(value, '"') + '"';
}

export function renderTrimtick(value) {
  let raw = value;
  if (value.includes('\n')) {
    const lines = value.split('\n');
    const first = lines.find(line => line.length > 0) ?? '';
    const gutter = first.startsWith('\t') ? ' ' : '\t';
    raw = '\n' + lines.map(line => line.length === 0 ? '' : gutter + line).join('\n');
  }
  return applyTrimticks(raw) === value ? '>\x60' + escapeText(raw, '\x60') + '\x60' : undefined;
}

export function minimise(text) {
  const { tokens, errors } = tokenize(text);
  if (errors.length) throw renderError(undefined, errors[0].message);
  let end = 0;
  let previous;
  const chunks = [];
  for (const token of tokens) {
    const { start, end: tokenEnd } = token.span;
    let gap = text.slice(end, start.offset);
    if (gap.includes('\n')) gap = gap.replace(/[ \t]+$/u, '');
    else if (!previous || token.type === 'Equals' || previous === 'Equals' || previous === 'Comma') {
      gap = gap.replace(/^[ \t]+$/u, '');
    }
    chunks.push(gap, text.slice(start.offset, tokenEnd.offset));
    end = tokenEnd.offset;
    previous = token.type;
  }
  return chunks.join('');
}

function renderError(path, message) {
  return new ProjectionError('PROJECT_UNREPRESENTABLE', message, { path });
}
