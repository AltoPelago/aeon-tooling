import { ProjectionError } from './contract.js';

// Portable record order need not be a legal source order. A reference between
// subtrees constrains the two branches under their nearest common owner.
export function orderBodyReferences(nodes) {
  const dependencies = new Map();
  const scopes = new Set();
  for (const source of nodes.values()) {
    const { kind, path, value } = source.record;
    if (path === undefined || (kind !== 'CloneReference' && kind !== 'PointerReference')) continue;
    const target = nodes.get('body:' + value);
    if (!target) throw orderError(path, 'Reference target has no body binding');
    const branches = movableBranches(target, source);
    if (!branches) continue;

    const [earlier, later] = branches;
    let prerequisites = dependencies.get(later);
    if (!prerequisites) {
      prerequisites = new Set();
      dependencies.set(later, prerequisites);
    }
    prerequisites.add(earlier);
    scopes.add(later.siblings);
  }
  for (const siblings of scopes) orderSiblings(siblings, dependencies);
}

function movableBranches(target, source) {
  let earlier = target;
  let later = source;
  const path = source.record.path;
  while (earlier.depth > later.depth) {
    if (earlier.owner === later) {
      if (earlier.attribute) return;
      throw orderError(path, 'Reference precedes a target in its own value');
    }
    earlier = earlier.owner;
  }
  while (later.depth > earlier.depth) {
    if (later.owner === earlier) {
      if (!later.attribute) return;
      throw orderError(path, 'Reference in an attribute precedes the target binding it annotates');
    }
    later = later.owner;
  }
  if (earlier === later) throw orderError(path, 'Reference targets itself');
  while (earlier.owner !== later.owner) {
    earlier = earlier.owner;
    later = later.owner;
  }

  // A binding's attributes precede its value and descendants. Only sibling
  // members or sibling attributes can be moved within their group.
  if (earlier.siblings !== later.siblings) {
    if (earlier.attribute) return;
    throw orderError(path, 'Reference in attributes precedes its target in the binding value');
  }
  if (earlier.position !== undefined) {
    if (earlier.position < later.position) return;
    throw orderError(path, 'Reference precedes its target in a fixed sequence');
  }
  return [earlier, later];
}

function orderSiblings(siblings, dependencies) {
  const ordered = [];
  const pending = new Set();
  const emitted = new Set();
  const stack = [];

  function enter(node) {
    pending.add(node);
    stack.push({ node, prerequisites: dependencies.get(node)?.values() });
  }

  // Visit inputs in order and emit each node's prerequisites first. Use an
  // explicit stack so a long chain of siblings does not exhaust the JS stack.
  for (const node of siblings) {
    if (emitted.has(node)) continue;
    enter(node);
    while (stack.length > 0) {
      const current = stack.at(-1);
      const prerequisite = current.prerequisites?.next().value;
      if (prerequisite) {
        if (pending.has(prerequisite)) {
          throw orderError(current.node.record.path, 'Reference dependencies form a cycle between sibling bindings');
        }
        if (!emitted.has(prerequisite)) enter(prerequisite);
      } else {
        stack.pop();
        pending.delete(current.node);
        emitted.add(current.node);
        ordered.push(current.node);
      }
    }
  }
  for (const [index, node] of ordered.entries()) siblings[index] = node;
}

function orderError(path, message) {
  return new ProjectionError('PROJECT_UNREPRESENTABLE', message, { path });
}
