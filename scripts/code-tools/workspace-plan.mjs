// Shared preview/guest parser. Commands are executable only after a deliberate
// UI action, in the existing offline disposable guest, never in the broker.
export function readTasks(source) {
  if (typeof source !== 'string' || source.length > 16384) throw Error('Invalid task file');
  const data = JSON.parse(source);
  if (!data || data.version !== 1 || !Array.isArray(data.tasks) || data.tasks.length > 16) throw Error('Invalid tasks');
  const ids = new Set();
  return data.tasks.map(task => {
    if (!task || !/^[a-zA-Z0-9_-]{1,48}$/.test(task.id) || typeof task.id !== 'string' ||
      ids.has(task.id) || !Array.isArray(task.commands) || !task.commands.length || task.commands.length > 8 ||
      !task.commands.every(validCommand) || (task.packages !== undefined && typeof task.packages !== 'boolean')) throw Error('Invalid task');
    ids.add(task.id);
    return { id: task.id, commands: task.commands, packages: task.packages === true };
  });
}
export function validCommand(command) {
  return typeof command === 'string' && !!command.trim() && command.length <= 2048 &&
    !/[\p{Cc}]/u.test(command.replace(/[\n\t]/g, ''));
}

// Source-only npm vendoring: exact pins, no registry, no install scripts, no
// native binaries, no archive extraction, no URLs. Resolve transitive pins
// before copying anything. A conflicting version fails closed.
export function packagePlan(files) {
  const sources = new Map(files.map(f => [f.name, f.source]));
  const manifest = name => {
    const source = sources.get(name);
    if (!source || source.length > 65536) throw Error('Missing or invalid manifest: ' + name);
    const value = JSON.parse(source);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid manifest: ' + name);
    return value;
  };
  const idPattern = /^(?:@[a-z0-9][a-z0-9_-]{0,62}\/)?[a-z0-9][a-z0-9_.-]{0,63}$/;
  const versionPattern = /^\d{1,8}\.\d{1,8}\.\d{1,8}$/;
  const pins = new Map(), copies = [];
  function dependencies(data) {
    for (const key of ['peerDependencies', 'optionalDependencies']) {
      if (data[key] && Object.keys(data[key]).length) throw Error('Unsupported ' + key);
    }
    const deps = data.dependencies ?? {};
    if (!deps || typeof deps !== 'object' || Array.isArray(deps)) throw Error('Invalid dependencies');
    for (const [id, version] of Object.entries(deps)) {
      if (!idPattern.test(id) || typeof version !== 'string' || !versionPattern.test(version)) throw Error('Exact local dependency pin required: ' + id);
      if (pins.has(id)) {
        if (pins.get(id) !== version) throw Error('Conflicting versions: ' + id);
        continue;
      }
      if (pins.size >= 64) throw Error('Too many dependencies');
      pins.set(id, version);
      const base = 'vendor/npm/' + id + '/' + version + '/';
      const local = manifest(base + 'package.json');
      if (local.name !== id || local.version !== version) throw Error('Package identity mismatch: ' + id);
      for (const [name, source] of sources) {
        if (!name.startsWith(base)) continue;
        const relative = name.slice(base.length);
        if (!relative || relative.split('/').some(part => part === 'node_modules' || part === '__proto__') ||
            /\.(?:node|wasm|exe|dll|so|dylib)$/i.test(relative)) throw Error('Unsupported vendor path');
        copies.push({ name: 'node_modules/' + id + '/' + relative, source });
      }
      dependencies(local);
    }
  }
  if (files.some(f => f.name === 'node_modules' || f.name.startsWith('node_modules/'))) throw Error('Select vendor sources, not node_modules');
  dependencies(manifest('package.json'));
  return { pins: [...pins].map(([name, version]) => ({ name, version })), copies };
}
