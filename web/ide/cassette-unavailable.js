// Cassette is not on npm yet. Standalone Studio builds still support files.
export const CassetteCoreDb = {
  openOpfs() { throw Error('Cassette was not built alongside Studio.') }
}
