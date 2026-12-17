import { yamlToDocument, yamlToAesWithAnnotations } from './yaml-aes.js';
import { aesToAeon } from '../../json-core/src/aeon.js';
import { encodeTelex } from '../../toml-core/src/telex.js';
export { aesToAeon, encodeTelex };
export { YamlAesError, yamlToAesWithAnnotations, yamlToDocument } from './yaml-aes.js';

export function yamlToAes(input, options) {
  return yamlToDocument(input, options).records;
}

export function yamlToAeon(input, options = {}) {
  const { records, annotations, provenance } = yamlToAesWithAnnotations(input, options);
  return aesToAeon(records, { ...options, annotations, provenance });
}
export const yamlToTelex = (input, options) => encodeTelex(yamlToAes(input, options));
