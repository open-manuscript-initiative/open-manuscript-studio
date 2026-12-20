export type Template = { command: string; body: string };

export function builtins(language: string): Template[] {
  switch (language) {
    case 'python': return [
      { command: 'fn', body: 'def #{1:name}(#{2:arg}):\n\t#{3:pass}' },
      { command: 'loop', body: 'for #{1:item} in #{2:items}:\n\t#{3:pass}' },
      { command: 'table', body: 'import omi\nomi.table([["#{1:column}"], [#{2:value}]])' },
    ];
    case 'javascript': case 'typescript': case 'jsx': case 'tsx': return [
      { command: 'fn', body: 'function #{1:name}(#{2:arg}) {\n\t#{3}\n}' },
      { command: 'loop', body: 'for (const #{1:item} of #{2:items}) {\n\t#{3}\n}' },
      { command: 'log', body: 'console.log(#{1:value});' },
    ];
    case 'lua': return [{ command: 'fn', body: 'local function #{1:name}(#{2:arg})\n\t#{3}\nend' }];
    case 'sql': return [{ command: 'sel', body: 'SELECT #{1:*} FROM #{2:table_name} WHERE #{3:1=1};' }];
    default: return [];
  }
}

export function validBody(body: unknown): body is string {
  return typeof body === 'string' && body.length <= 4096 && !!body.trim() && body.split(/[#$]\{/).length <= 33;
}

export function validTemplates(data: unknown, language: string): data is Template[] {
  const commands = new Set(builtins(language).map(t => t.command));
  return Array.isArray(data) && data.length <= 32 && data.every(t => {
    if (!t || typeof t.command !== 'string' || !/^[\p{ID_Start}_][\p{ID_Continue}]{0,31}$/u.test(t.command) ||
        commands.has(t.command) || !validBody(t.body)) return false;
    commands.add(t.command);
    return true;
  });
}

export function loadTemplates(storage: string, language: string) {
  try {
    const raw = localStorage.getItem(storage);
    const entries: unknown = raw === null ? [] : JSON.parse(raw);
    if (validTemplates(entries, language)) return { raw, entries };
  } catch { /* Storage can be disabled. Built-in commands remain available. */ }
}

export function expansion(before: string, templates: Template[]) {
  const word = /[\p{ID_Continue}$]+$/u.exec(before)?.[0];
  return templates.find(t => t.command === word);
}
