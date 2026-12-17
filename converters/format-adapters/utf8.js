// Match TextEncoder's byte count, including replacement of lone surrogates,
// without allocating an encoded copy or slicing a source range.
export function utf8ByteLength(text, start = 0, end = text.length) {
  let bytes = 0;
  for (let index = start; index < end; index++) {
    const codepoint = text.codePointAt(index);
    if (codepoint <= 0x7f) bytes++;
    else if (codepoint <= 0x7ff) bytes += 2;
    else if (codepoint <= 0xffff || index + 1 === end) bytes += 3;
    else {
      bytes += 4;
      index++;
    }
  }
  return bytes;
}
