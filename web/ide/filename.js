export function downloadName(name) {
  return /\.aeon$/i.test(name) ? name : name + '.aeon'
}

export function renameFile(value, previous) {
  const name = value.trim()
  if (name === previous || !name.replace(/\.aeon$/i, '').trim() ||
      /^[.]+$/.test(name) || /[\\/\x00-\x1f]/.test(name)) return previous
  return downloadName(name)
}
