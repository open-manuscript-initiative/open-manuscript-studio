// A full OMI LaTeX recovery wrapper is private even after a file rename.
// This also rejects damaged wrappers (e.g. a missing or edited first line)
// from generic source exchange; the dedicated recovery parser validates them.
export function privateLatexSource(name, source) {
  return /\.omi\.tex$/i.test(name) || /^(?:\uFEFF)?% OMI(?:-ARCHIVE\/|-PACKAGE\s*$)/m.test(source);
}
