import { useState } from 'react';
import { searchCopy } from '../../../i18n/sourceSearch';
import type { FindOptions } from '../../../model/projectSearch';
import { loadPresets, makePreset, presetLimit, recallPreset, writePresets } from '../../../model/projectSearchPresets';

type Props = {
  storage: string; lang: string; options: FindOptions; validFilters: boolean; validSearch: boolean;
  restore: (options: FindOptions) => void;
};

export function SearchPresets({ storage, lang, options, validFilters, validSearch, restore }: Props) {
  const copy = searchCopy(lang);
  const [saved, setSaved] = useState(() => loadPresets(storage));
  const [name, setName] = useState('');
  const [onlyFilters, setOnlyFilters] = useState(false);
  const [chosen, choose] = useState('');
  const [confirming, confirm] = useState(false);
  const [message, notify] = useState<'invalidName' | 'conflict' | 'unavailable' | 'saved' | 'removed'>();
  const selected = saved?.entries.find(row => row.name === chosen);
  function select(value: string) {
    choose(value);
    notify(undefined);
    confirm(false);
  }
  function change(remove: boolean) {
    if (!saved) return;
    const preset = makePreset(name, options, onlyFilters);
    const entries = remove ? saved.entries.filter(row => row !== selected) : [...saved.entries, preset];
    const next = writePresets(storage, saved, entries);
    if (typeof next === 'string') return notify(next);
    setSaved(next);
    select(remove ? '' : preset.name);
    if (!remove) setName('');
    notify(remove ? 'removed' : 'saved');
  }
  const full = saved?.entries.length === presetLimit;
  return <div className="code-search-presets">
    <small>{copy.localHint}</small>
    {saved && <>
      <label>{copy.presetName}<input maxLength={64} value={name} onChange={event => {
        setName(event.target.value); notify(undefined); confirm(false);
      }} /></label>
      <label><input type="checkbox" checked={onlyFilters} onChange={event => setOnlyFilters(event.target.checked)} />
        {copy.onlyFilters}</label>
      <button type="button" disabled={full || !name.trim() || !(onlyFilters ? validFilters : validSearch)}
        onClick={() => change(false)}>{copy.savePreset}</button>
      {full && <small>{copy.full}</small>}
      {saved.entries.length > 0 && <div>
        <select aria-label={copy.choosePreset} value={chosen} onChange={event => select(event.target.value)}>
          <option value="">{copy.choosePreset}</option>
          {saved.entries.map(row => <option key={row.name} value={row.name}>
            {row.name}{row.find ? '' : ' · ' + copy.onlyFilters}
          </option>)}
        </select>
        <button type="button" disabled={!selected} onClick={() => {
          if (selected) restore(recallPreset(selected, options));
        }}>{copy.loadPreset}</button>
        <button type="button" disabled={!selected} onClick={() => confirming ? change(true) : confirm(true)}>
          {confirming ? copy.confirmRemove : copy.removePreset}
        </button>
        {confirming && <button type="button" onClick={() => confirm(false)}>{copy.cancel}</button>}
      </div>}
    </>}
    {(!saved || message) && <small role="status">{copy[message ?? 'unavailable']}</small>}
    {(!saved || message === 'conflict' || message === 'unavailable') && <button type="button" onClick={() => {
      setSaved(loadPresets(storage)); select('');
    }}>{copy.reload}</button>}
  </div>;
}
