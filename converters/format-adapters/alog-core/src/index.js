import { compileToTelex } from '@altopelago/aeon-core';
import { aesToAeon } from '../../json-core/src/aeon.js';
import { encodeTelex } from '../../toml-core/src/telex.js';
import { parseAlog, parseAlogDocument, parseAlogStream } from './alog-aes.js';

export { aesToAeon, encodeTelex };
export { AlogAesError, DEFAULT_ALOG_AES_LIMITS } from './alog-aes.js';

export const alogToAes = (input, options) => parseAlog(input, compileToTelex, options);
export const alogToDocument = (input, options) => parseAlogDocument(input, compileToTelex, options);
export const alogToAesStream = (chunks, options) => parseAlogStream(chunks, compileToTelex, options);

export function alogToAeon(input, options) {
  const { records, provenance } = alogToDocument(input, options);
  return aesToAeon(records, { ...options, provenance });
}
export const alogToTelex = (input, options) => encodeTelex(alogToAes(input, options));
