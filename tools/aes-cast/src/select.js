import { formatPath } from '@altopelago/aeon-aes';
import { parseAddress } from '@altopelago/sansa';
import { AesCastError } from './error.js';

const pathSteps = new Set(['member', 'position']);
const containers = new Set(['ObjectNode', 'ListNode', 'TupleLiteral', 'NodeLiteral']);
// Locate segment boundaries in paths already validated by AES. Quoted
// members are consumed whole, and indexes stay in text form.
const canonicalSegment = /\.@\.|\.(?:[A-Za-z_][A-Za-z0-9_]*|\["(?:[^"\\]|\\.)*"\])|\[[0-9]+\]/gu;

export function compileSelector(selector, rule) {
  if (typeof selector !== 'string') {
    throw new AesCastError('CAST_INVALID_SELECTOR', 'Expected a SANSA selector string', { rule });
  }
  if (selector.includes(':') && hasQualifier(selector)) {
    throw new AesCastError('CAST_UNSUPPORTED_SELECTOR', 'Casting selectors do not accept qualifiers', { rule });
  }
  const result = parseAddress(selector);
  if (!result.ok) {
    const diagnostic = result.errors[0];
    throw new AesCastError('CAST_INVALID_SELECTOR', diagnostic.message, { rule, detailCode: diagnostic.code });
  }
  const { address } = result;
  if (address.root.kind !== 'absolute' || address.qualifierExpression || !address.selectors.length ||
      address.selectors.some(step => !pathSteps.has(step.type) && step.type !== 'directExpansion')) {
    throw new AesCastError('CAST_UNSUPPORTED_SELECTOR',
      'Use an absolute member or position path with optional direct wildcards (.*)', { rule });
  }
  return address.selectors.map(step => {
    if (step.type === 'directExpansion') return null;
    return formatPath({ segments: [step.type === 'member' ?
      { type: 'member', key: step.name } : { type: 'index', index: step.index }] });
  });
}

function hasQualifier(selector) {
  let quoted = false;
  for (let index = 0; index < selector.length; index += 1) {
    const character = selector[index];
    if (quoted && character === '\\') index += 1;
    else if (character === '"') quoted = !quoted;
    else if (!quoted && character === ':') return true;
  }
  return false;
}

export function indexEvents(records, needsWildcards) {
  const events = new Map(records.map(event => [event.path, event]));
  const children = new Map();
  if (needsWildcards) {
    for (const event of records) {
      const parent = parentPath(event.path);
      if (parent === null) continue;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(event.path);
    }
  }
  return { events, children };
}

function parentPath(path) {
  let last;
  for (const match of path.matchAll(canonicalSegment)) {
    if (match[0] === '.@.') return null;
    last = match.index;
  }
  return path.slice(0, last);
}

export function selectEvents(steps, { events, children }, rule) {
  let paths = ['$'];
  for (const step of steps) {
    const next = [];
    for (const parent of paths) {
      if (step === null) {
        if (parent !== '$' && !containers.has(events.get(parent).kind)) {
          throw new AesCastError('CAST_EXPECTED_CONTAINER', 'A wildcard requires a container', { rule, path: parent });
        }
        for (const child of children.get(parent) ?? []) next.push(child);
      } else {
        const path = parent + step;
        if (!events.has(path)) {
          throw new AesCastError('CAST_MISSING_PATH', 'Required binding is missing', { rule, path });
        }
        next.push(path);
      }
    }
    paths = next;
  }
  return paths.map(path => events.get(path));
}
