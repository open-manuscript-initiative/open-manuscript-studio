import { useState } from 'react';
import { projectTools } from '../../i18n/projectTools';
import { toolCopy } from './localTools';
import { builtins, loadTemplates, validBody, validTemplates, type Template } from './snippets';

const en = {
  choose: 'Choose snippet', fresh: 'New snippet', command: 'Quick command', body: 'Template',
  save: 'Save snippet', remove: 'Delete snippet', insert: 'Insert snippet',
  hint: 'Type a command in the primary editor and press Ctrl+Alt+Space. Tab moves between fields. Saved locally per language.',
  invalid: 'Use a unique identifier (1–32 characters), up to 32 fields and 32 custom snippets per language.',
  conflict: 'Snippets changed in another window. Reopen this panel.',
};
const hu: typeof en = {
  choose: 'Sablon kiválasztása', fresh: 'Új kódsablon', command: 'Gyorsparancs', body: 'Sablonszöveg',
  save: 'Sablon mentése', remove: 'Sablon törlése', insert: 'Sablon beszúrása',
  hint: 'Írd be a parancsot az elsődleges szerkesztőbe, majd nyomd meg a Ctrl+Alt+Szóköz billentyűket. A Tab léptet a mezők között. A sablonokat nyelvenként, helyben tároljuk.',
  invalid: 'Adj meg egyedi azonosítót (1–32 karakter). Legfeljebb 32 mező és nyelvenként 32 saját sablon használható.',
  conflict: 'A sablonok másik ablakban változtak. Nyisd meg újra a panelt.',
};
const de: typeof en = {
  choose: 'Vorlage auswählen', fresh: 'Neue Vorlage', command: 'Kurzbefehl', body: 'Vorlagentext',
  save: 'Vorlage speichern', remove: 'Vorlage löschen', insert: 'Vorlage einfügen',
  hint: 'Befehl im Haupteditor eingeben und Strg+Alt+Leertaste drücken. Tab wechselt die Felder. Lokale Speicherung je Sprache.',
  invalid: 'Eindeutigen Bezeichner (1–32 Zeichen) verwenden. Bis zu 32 Felder und 32 eigene Vorlagen je Sprache.',
  conflict: 'Vorlagen in einem anderen Fenster geändert. Bereich erneut öffnen.',
};

const empty = { command: '', body: '' };
export function SnippetPanel({ storage, language, lang, busy, insert }: {
  storage: string; language: string; lang: string; busy: boolean; insert: (body: string) => void;
}) {
  const copy = lang.startsWith('hu') ? hu : lang.startsWith('de') ? de : en;
  const [saved, update] = useState(() => loadTemplates(storage, language));
  const [selected, select] = useState('');
  const [draft, edit] = useState<Template>(empty);
  const [error, fail] = useState('');
  const presets = builtins(language);
  const locked = presets.some(t => t.command === selected);
  const templates = [...presets, ...saved?.entries ?? []];
  const storageError = toolCopy(lang).storage;
  function choose(t: Template) { select(t.command); edit(t); fail(''); }
  function save(remove: boolean) {
    if (!saved || locked) return;
    const entries = saved.entries.filter(t => t.command !== selected);
    if (!remove) entries.push(draft);
    if (!validTemplates(entries, language)) return fail(copy.invalid);
    try {
      if (localStorage.getItem(storage) !== saved.raw) return fail(copy.conflict);
      const raw = JSON.stringify(entries);
      localStorage.setItem(storage, raw);
      update({ entries, raw });
      choose(remove ? empty : draft);
    } catch { fail(storageError); }
  }
  return <section className="code-local" aria-label={projectTools(lang).snippets}>
    <p>{copy.hint} <code>{'#{1:x} + #{2:y}'}</code></p>
    <fieldset disabled={busy}>
      <label>{copy.choose}<select value={selected} onChange={event =>
        choose(templates.find(t => t.command === event.target.value) ?? empty)}>
        <option value="">{copy.fresh}</option>
        {templates.map(t => <option key={t.command}>{t.command}</option>)}
      </select></label>
      <label>{copy.command}<input maxLength={64} readOnly={locked} value={draft.command}
        onChange={event => edit({ ...draft, command: event.target.value })} /></label>
      <label>{copy.body}<textarea rows={3} cols={42} readOnly={locked} value={draft.body} maxLength={4096}
        spellCheck={false} onChange={event => edit({ ...draft, body: event.target.value })} /></label>
      <button type="button" disabled={!validBody(draft.body)}
        onClick={() => insert(draft.body)}>{copy.insert}</button>
      <button type="button" disabled={locked || !saved} onClick={() => save(false)}>{copy.save}</button>
      <button type="button" disabled={locked || !saved || !selected} onClick={() => save(true)}>{copy.remove}</button>
    </fieldset>
    {(!saved || error) && <p role="alert">{error || storageError}</p>}
  </section>;
}
