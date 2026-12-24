export const lockName = 'omi.lock.json';
type File = { name: string; language?: string; source?: string };
type Pin = { name: string; version: string; path: string };

// A lock maps package imports to explicit copies supplied with the project.
// A version range, malformed lock or duplicate lock must never select a copy.
export function packagePins(files: readonly File[], python = false) {
  const locks = files.filter(file => file.name === lockName);
  const pins = new Map<string, Pin>();
  if (!locks.length) return pins;
  const lock = locks[0]!;
  if (locks.length !== 1 || lock.language !== 'json' || !lock.source || lock.source.length > 16384) return;
  try {
    const data = JSON.parse(lock.source);
    const packages = python ? data.python : data.packages;
    if (packages === undefined && ((python ? data.packages : data.python) ||
        (data.types && typeof data.types === 'object' && !Array.isArray(data.types)))) return pins;
    if (!packages || typeof packages !== 'object' || Array.isArray(packages)) return;
    for (const [name, version] of Object.entries(packages)) {
      if (python) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(name) || typeof version !== 'string' ||
            !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version)) return;
        pins.set(name, { name, version, path: 'vendor/python/' + name + '/' + version + '/' });
        continue;
      }
      if (!/^(?:@[a-z0-9][a-z0-9_-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) ||
          name.length > 100 || name.endsWith('.') || typeof version !== 'string' ||
          !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version)) return;
      pins.set(name, { name, version, path: 'vendor/' + name + '/' + version + '/index' });
    }
    return pins;
  } catch { return; }
}
