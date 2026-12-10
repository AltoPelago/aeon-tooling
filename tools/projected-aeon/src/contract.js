const defaults = Object.freeze({
  version: 1,
  ordered: false,
  minimised: false,
  line_normalised: false,
  target_mode: null,
  lossy: false,
});
const modes = new Set(['transport', 'custom', 'strict']);

export class ProjectionError extends Error {
  constructor(code, message, { option, path, cause } = {}) {
    super(message, { cause });
    this.name = 'ProjectionError';
    this.code = code;
    this.option = option;
    this.path = path;
  }
}

export function normalizeProjectionContract(contract = {}) {
  if (contract === null || typeof contract !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(contract))) {
    throw new ProjectionError('PROJECT_INVALID_CONTRACT', 'Expected a projection contract object');
  }
  const resolved = { ...defaults };
  for (const option of Reflect.ownKeys(contract)) {
    if (!Object.hasOwn(defaults, option)) {
      throw contractError(String(option), 'Unknown projection option');
    }
    const value = contract[option];
    if (option === 'version') {
      if (value !== 1) throw contractError(option, 'Expected projection version 1');
    } else if (option === 'target_mode') {
      if (value !== null && !modes.has(value)) {
        throw contractError(option, 'Expected transport, custom, strict or null');
      }
    } else if (typeof value !== 'boolean') {
      throw contractError(option, 'Expected a boolean');
    }
    resolved[option] = value;
  }
  return Object.freeze(resolved);
}

export function encodeProjectionContract(contract) {
  return JSON.stringify(normalizeProjectionContract(contract));
}

function contractError(option, message) {
  return new ProjectionError('PROJECT_INVALID_CONTRACT', message, { option });
}
