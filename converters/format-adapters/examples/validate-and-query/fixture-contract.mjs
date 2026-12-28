// Explicit test inputs for the locked package lane. Never translate user schemas.
const release = process.env.AEOS_FIXTURE_CONTRACT;
if (release !== undefined && release !== '0.21.0') {
  throw new Error('Unknown AEOS fixture contract');
}
export const kindKey = release ? 'type' : 'kind';
export const schemaDirectory = new URL(release ? './schemas/0.21.0/' : './schemas/', import.meta.url);
