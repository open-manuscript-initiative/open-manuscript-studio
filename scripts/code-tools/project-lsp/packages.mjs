import { extensions } from './languages.mjs';

// Shared by the editor preview and the isolated guest. Never interpret a lock
// entry as a path or a command. Only match the existing, selected buffer names.
export const packageLanguages = ['php', 'ruby', 'powershell', 'julia', 'r', 'lua', 'sql'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const version = /^\d{1,8}\.\d{1,8}\.\d{1,8}$/;
const validName = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}[A-Za-z0-9_-]$|^[A-Za-z0-9_]$/;

function readPins(source, language) {
  if (typeof source !== 'string' || source.length > 16384) return;
  try {
    const data = JSON.parse(source);
    if (!object(data)) return;
    if (!Object.hasOwn(data, 'types')) return new Map();
    if (!object(data.types)) return;
    // JSON.parse alone silently keeps the last duplicate key. Count original
    // object fields as well, including escaped spellings of the same key.
    let fields = 0;
    for (const token of source.matchAll(/"(?:[^"\\]|\\.)*"|:/g)) if (token[0] === ':') fields++;
    let actual = 0;
    const pending = [data];
    while (pending.length) {
      const current = pending.pop();
      if (object(current)) actual += Object.keys(current).length;
      for (const item of Object.values(current)) if (item && typeof item === 'object') pending.push(item);
    }
    if (fields !== actual) return;
    const section = Object.hasOwn(data.types, language) ? data.types[language] : {};
    if (!object(section) || Object.keys(section).length > 128) return;
    const entries = Object.entries(section);
    if (entries.some(([id, v]) => !validName.test(id) || typeof v !== 'string' || !version.test(v))) return;
    if (['powershell', 'php', 'sql'].includes(language) &&
        new Set(entries.map(([id]) => id.toLowerCase())).size !== entries.length) return;
    return new Map(entries);
  } catch { return; }
}

export function typePackages(language, files) {
  const libraries = new Map(), excluded = new Set(), missing = [], inactive = [];
  if (!packageLanguages.includes(language)) return { libraries, excluded, missing, inactive, invalid: false };
  const locks = files.filter(f => f.name === 'omi.lock.json');
  const pins = !locks.length ? new Map() : locks.length === 1 && readPins(locks[0].source, language);
  const seen = new Set(), ignored = new Set();
  for (const { name } of files) {
    if (!name.startsWith('vendor/' + language + '/')) continue;
    const [, , id, release, ...path] = name.split('/');
    if (!extensions[language].includes(name.split('.').pop().toLowerCase())) continue;
    if (pins && path.length && pins.get(id) === release && version.test(release)) {
      libraries.set(name, { id, version: release, path: path.join('/') });
      seen.add(id);
    } else {
      excluded.add(name);
      if (validName.test(id) && version.test(release)) ignored.add(id + '@' + release);
    }
  }
  if (pins) for (const [id, release] of pins) if (!seen.has(id)) missing.push(id + '@' + release);
  inactive.push(...ignored);
  return { libraries, excluded, missing, inactive, invalid: !pins };
}
