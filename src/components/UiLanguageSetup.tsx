import { Check, Languages, LoaderCircle, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CATALOG_LOCALES } from '../i18n/catalogLocales';
import { localeLabels, supportedLocales, unpackUiDictionary } from '../i18n/config';
import { installUiPacks, type UiSelection } from '../i18n/nativeUiPacks';
import { getStudioLocaleDirection, type StudioUiLocale as Locale } from '../i18n/platformLocales';
import { setupLabels, setupNotes } from '../i18n/uiSetupCopy';
import './UiLanguageSetup.css';

const canonical = new Set<string>(CATALOG_LOCALES);
function fold(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function UiLanguageSetup({ initial, onAccept, onCancel }: {
  initial: UiSelection;
  onAccept: (selection: UiSelection) => void;
  onCancel?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [locales, setLocales] = useState(initial.locales);
  const [active, setActive] = useState(initial.active);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [title, search, primary, install, save, cancel] = setupLabels[active];
  const [hint, empty, error, partial, required] = setupNotes[active];
  const rows = useMemo(() => {
    const display = (locale: Locale) => typeof Intl.DisplayNames === 'function'
      ? new Intl.DisplayNames(locale, { type: 'language' }) : null;
    const names = display(active);
    const originalNames = initial.active === active ? names : display(initial.active);
    return supportedLocales.map(tag => {
      const label = localeLabels[tag];
      const name = names?.of(tag) ?? label;
      // Keep the search and row order stable when previewing another default.
      const original = originalNames?.of(tag) ?? label;
      return { tag, label, name, original, search: fold([tag, name, original, label].join(' ')) };
    }).sort((a, b) => Number(initial.locales.includes(b.tag)) - Number(initial.locales.includes(a.tag))
      || a.original.localeCompare(b.original, initial.active));
  }, [initial, active]);
  const filter = fold(query.trim());
  const visible = rows.filter(row => row.search.includes(filter));

  useEffect(() => {
    const element = dialog.current!;
    if (typeof element.showModal !== 'function') {
      element.setAttribute('open', '');
      return () => element.removeAttribute('open');
    }
    element.querySelector('h1')?.setAttribute('autofocus', '');
    element.showModal();
    return () => element.close();
  }, []);

  function toggle(tag: Locale) {
    const next = locales.includes(tag) ? locales.filter(item => item !== tag) : [...locales, tag];
    setLocales(next);
    if (next.length && !next.includes(active)) setActive(next[0]);
    setFailed(false);
  }

  async function apply() {
    if (busy || !locales.length) return;
    setBusy(true);
    setFailed(false);
    try {
      await installUiPacks({ locales, active }, unpackUiDictionary);
      onAccept({ locales, active });
    } catch (reason) {
      console.warn('UI pack installation failed:', reason instanceof Error ? reason.name + ': ' + reason.message : String(reason));
      setBusy(false);
      setFailed(true);
    }
  }

  return (
    <dialog ref={dialog} className="ui-setup" aria-labelledby="ui-setup-title"
      lang={active} dir={getStudioLocaleDirection(active)}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onCancel={event => { event.preventDefault(); if (!busy) onCancel?.(); }}>
      <div className="ui-setup-brand">
        <img src="/android-chrome-512x512.png" alt="" width="44" height="44" />
        <strong>{active === 'hu' ? 'OMI Stúdió' : 'OMI Studio'}</strong>
      </div>
      <h1 id="ui-setup-title" tabIndex={-1}>{title}</h1>
      <p role="status">{locales.length ? hint : required}</p>
      <label className="ui-setup-search">
        <Search size={18} aria-hidden="true" />
        <input type="search" aria-label={search} placeholder={search} value={query}
          onChange={event => setQuery(event.target.value)} />
        <span aria-live="polite">{locales.length} / {supportedLocales.length}</span>
      </label>
      <div className="ui-setup-list" role="group" aria-labelledby="ui-setup-title">
        {visible.map(({ tag, label, name }) => (
          <label key={tag}>
            <input type="checkbox" value={tag} checked={locales.includes(tag)}
              disabled={busy} onChange={() => toggle(tag)} />
            <span>
              <bdi lang={tag}>{label}</bdi>
              <small>{fold(name) === fold(label) ? <bdi dir="ltr">{tag}</bdi> : name}</small>
            </span>
          </label>
        ))}
        {!visible.length && <p role="status">{empty}</p>}
      </div>
      <label className="ui-setup-default">
        <Languages size={18} aria-hidden="true" />{primary}
        <select aria-label={primary} value={active} disabled={busy || !locales.length}
          onChange={event => setActive(event.target.value as Locale)}>
          {locales.map(tag => <option key={tag} value={tag}>{localeLabels[tag]}</option>)}
        </select>
      </label>
      {locales.some(tag => !canonical.has(tag)) && <p role="status">{partial}</p>}
      {failed && <p role="alert">{error}</p>}
      <div className="ui-setup-actions">
        {onCancel && <button type="button" disabled={busy} onClick={onCancel}>{cancel}</button>}
        <button type="button" disabled={busy || !locales.length} onClick={apply} aria-busy={busy}>
          {busy ? <LoaderCircle aria-hidden="true" size={18} /> : <Check aria-hidden="true" size={18} />}
          {onCancel ? save : install}
        </button>
      </div>
    </dialog>
  );
}
