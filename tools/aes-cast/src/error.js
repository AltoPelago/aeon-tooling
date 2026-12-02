export class AesCastError extends Error {
  constructor(code, message, { cause, ...context } = {}) {
    super(message, { cause });
    this.name = 'AesCastError';
    this.code = code;
    Object.assign(this, context);
  }
}
