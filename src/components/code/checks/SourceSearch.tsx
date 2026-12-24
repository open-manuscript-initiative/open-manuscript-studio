import { SearchPresets } from './SearchPresets';
import { resultKeys, sameResults, stepResult, type SearchVisit } from '../../../model/projectSearchNavigation';
import { searchScope } from '../../../model/projectSearchScope';
import { usePattern } from './usePattern';
import { substitution } from '../../../model/projectRegex';
import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { previewResultStatus, type SourceUnit } from '../../../editor/codeDocument';
import { searchCopy } from '../../../i18n/sourceSearch';
import { hitLimit, findSources, previewChanges, type FindOptions, type Location, type SearchReport, type SourceChange } from '../../../model/projectSearch';
import type { CodeTarget } from '../useCodeEditor';
import { withinBudget } from './project';
import { CheckSession } from './workerSession';

export type Lookup = { mode: 'find'; options: FindOptions; visit?: SearchVisit } |
  { mode: 'definition' | 'references'; position: number; files: SourceUnit[] };

type Props = {
  activeId?: string; steps?: Ref<(backwards: boolean) => void>;
  storage?: string; openIds: readonly string[]; files: SourceUnit[]; lang: string; workspace: NonNullable<NonNullable<CodeTarget>['workspace']>;
  lookup: Lookup; busy: boolean; draft: boolean; close: () => void;
  jump: (hit: Location, find?: SearchVisit) => void; apply: (changes: SourceChange[]) => void;
};

// Calculate line and column in one forward scan per file, including for
// symbols returned in a different order by the language service.
function rows(files: SourceUnit[], report: SearchReport) {
  let index = -1, offset = 0, line = 1, start = 0;
  return [...report.hits].sort((a, b) => a.index - b.index || a.from - b.from).map(hit => {
    if (index !== hit.index) { index = hit.index; offset = start = 0; line = 1; }
    const { source, name } = files[index]!;
    while (offset < hit.from) {
      if (source[offset++] === '\n') { start = offset; line++; }
    }
    const label = name + ' · ' + line + ':' + (hit.from - start + 1);
    const before = source.slice(Math.max(start, hit.from - 48), hit.from);
    const after = source.slice(hit.to, hit.to + 48).split('\n')[0];
    return { hit, label, before, match: hit.to - hit.from > 256 ? source.slice(hit.from, hit.from + 256) + '…' : source.slice(hit.from, hit.to), after };
  });
}

function MatchToggle({ label, selected, total, toggle }: {
  label: string; selected: number; total: number; toggle: (checked: boolean) => void;
}) {
  return <label><input type="checkbox" checked={selected === total}
    ref={node => { if (node) node.indeterminate = selected > 0 && selected < total; }}
    onChange={event => toggle(event.target.checked)} />{label} · {selected}/{total}</label>;
}

export function SourceSearch({ files, storage, openIds, activeId, steps, lang, workspace, lookup, draft, busy, close, jump, apply }: Props) {
  const copy = searchCopy(lang);
  const input = useRef<HTMLTextAreaElement>(null);
  const visit = lookup.mode === 'find' ? lookup.visit : undefined;
  const [page, setPage] = useState(visit?.page ?? 0);
  const [active, activate] = useState(visit?.active);
  const currentRow = useRef<HTMLButtonElement>(null);
  const current = useSyncExternalStore(workspace.subscribe, workspace.current);
  const available = useMemo(() => withinBudget(files), [files]);
  const [options, setOptions] = useState<FindOptions>(lookup.mode === 'find' ? lookup.options :
    { query: '', word: false, exact: false });
  const [symbols, setSymbols] = useState<SearchReport | null>();
  const filtered = !!(options.include || options.exclude || (options.scope && options.scope !== 'project'));
  const [presetsOpen, showPresets] = useState(false);
  const [filtersOpen, showFilters] = useState(filtered);
  const [replace, setReplace] = useState<{ matches: ReturnType<typeof rows>; open: boolean }>();
  const [replacement, setReplacement] = useState(visit?.review?.replacement ?? '');
  const [excluded, exclude] = useState(() => new Set(visit?.review?.excluded));
  const literal = lookup.mode === 'find';
  const stale = !current || (!literal && lookup.files !== files);
  useEffect(() => {
    if (!visit) input.current?.select();
    else if (visit.focusQuery) input.current?.focus();
  }, [visit]);
  useEffect(() => {
    if (lookup.mode === 'find' || stale || !available) return;
    const controller = new AbortController();
    const session = new CheckSession(true);
    session.symbols(lookup, controller.signal).then(result => {
      if (!controller.signal.aborted) setSymbols(result && 'hits' in result ? result : null);
      session.dispose();
    });
    return () => { controller.abort(); session.dispose(); };
  }, [lookup, stale, available]);
  const scope = useMemo(() => literal && available ? searchScope(files, options, openIds, activeId) : undefined,
    [literal, available, files, options, openIds, activeId]);
  const pattern = usePattern(scope?.sources ?? files, options, !!options.regex && !!scope?.sources.length && !stale, page);
  const report = useMemo(() => {
    if (!literal) return !stale ? symbols : undefined;
    if (!scope?.sources.length) return;
    if (!options.regex) return scope.restore(findSources(scope.sources, options, page));
    if (pattern && typeof pattern !== 'string') return scope.restore(pattern);
  }, [pattern, literal, scope, options, symbols, stale, page]);
  const matches = useMemo(() => report ? rows(files, report) : [], [files, report]);
  const paged = literal && (page > 0 || !!report?.truncated);
  const canReplace = !!(literal && !draft && !stale && report && matches.length);
  const keys = useMemo(() => resultKeys(files, matches), [files, matches]);
  const position = active === undefined ? -1 : keys.indexOf(active);
  const resumed = !replace && visit?.options === options && (visit.page ?? 0) === page && visit.review && sameResults(visit.review.keys, keys)
    ? visit.review : undefined;
  const review = replace?.matches === matches ? replace : resumed;
  const preview = !!review?.open && canReplace;
  function go(index: number, focusQuery = false) {
    const row = matches[index];
    if (!row || busy || stale || !workspace.current()) return;
    if (!literal) return jump(row.hit);
    const key = keys[index]!;
    activate(key);
    jump(row.hit, { options, page, active: key, focusQuery, review: canReplace && review
      ? { keys, excluded, replacement, open: review.open } : undefined });
    if (focusQuery) input.current?.focus();
  }
  function step(backwards: boolean, focusQuery = false) {
    const index = stepResult(matches.length, position, backwards);
    if (index !== undefined) go(index, focusQuery);
  }
  useImperativeHandle(steps, () => step);
  useEffect(() => {
    if (position >= 0) currentRow.current?.scrollIntoView({ block: 'nearest' });
  }, [position, active]);
  const groups = useMemo(() => {
    const grouped = new Map<number, number[]>();
    matches.forEach(({ hit }, i) => {
      const group = grouped.get(hit.index) ?? [];
      group.push(i);
      grouped.set(hit.index, group);
    });
    return grouped;
  }, [matches]);
  function select(indices: Iterable<number>, checked: boolean) {
    const next = new Set(excluded);
    for (const i of indices) {
      if (checked) next.delete(i);
      else next.add(i);
    }
    exclude(next);
  }
  const inserts = useMemo(() => preview ? matches.map(({ hit }) =>
    substitution(files[hit.index]!.source, hit, replacement)) : [], [files, matches, preview, replacement]);
  const changes = useMemo(() => {
    if (!preview) return [];
    const selected = matches.flatMap(({ hit }, i) => excluded.has(i) ? [] : [{ ...hit, insert: inserts[i] }]);
    if (selected.some(item => item.insert === undefined)) return;
    return previewChanges(files, selected, item => item.insert!);
  }, [preview, files, matches, excluded, inserts]);
  const impact = useMemo(() => {
    if (!changes?.length) return 0;
    const byId = new Map(changes.map(item => [item.id, item.after]));
    const edited = files.map(file => byId.has(file.id) ? { ...file, source: byId.get(file.id)! } : file);
    if (!withinBudget(edited)) return;
    return previewResultStatus(files, edited, workspace.results ?? []).filter(r =>
      r.before !== 'outdated' && r.after === 'outdated').length;
  }, [changes, files, workspace]);
  function changePage(next: number, patch: Partial<FindOptions> = {}) {
    setOptions({ ...options, ...patch });
    setPage(next);
    setReplace(undefined);
    exclude(new Set());
    activate(undefined);
  }
  function update(patch: Partial<FindOptions>) {
    changePage(0, patch);
  }
  const title = lookup.mode === 'find' ? copy.search : copy[lookup.mode];
  return <section className="code-search" aria-label={title}>
    <div>
      <strong>{title}</strong>
      {literal && <>
        <textarea ref={input} rows={options.query.includes('\n') ? 3 : 1} spellCheck={false} title={copy.newline} aria-label={copy.query} placeholder={copy.query} value={options.query} maxLength={256}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.altKey) return;
            if (event.ctrlKey || event.metaKey) {
              event.preventDefault();
              const field = event.currentTarget;
              if (field.value.length - (field.selectionEnd - field.selectionStart) < 256) {
                field.setRangeText('\n', field.selectionStart, field.selectionEnd, 'end');
                update({ query: field.value });
              }
              return;
            }
            event.preventDefault();
            if (!event.repeat) step(event.shiftKey, true);
          }}
          onChange={event => update({ query: event.target.value })} />
        <label><input type="checkbox" checked={options.exact} onChange={() => update({ exact: !options.exact })} />{copy.exact}</label>
        <label><input type="checkbox" checked={!!options.regex} onChange={() => update({ regex: !options.regex })} />{copy.regex}</label>
        <label><input type="checkbox" checked={options.word} onChange={() => update({ word: !options.word })} />{copy.word}</label>
        <button type="button" aria-expanded={filtersOpen} onClick={() => showFilters(!filtersOpen)}>
          {copy.filters}{scope && (filtered || filtersOpen) ? ' · ' + scope.sources.length + '/' + files.length : ''}
        </button>
        {storage && !stale && <button type="button" aria-expanded={presetsOpen}
          onClick={() => showPresets(!presetsOpen)}>{copy.presets}</button>}
      </>}
      <span role="status">{stale ? copy.stale : !available ? copy.size : literal && !scope ? copy.invalidFilter :
        literal && !scope?.sources.length ? copy.noFiles : report === null ? copy.failed :
        typeof pattern === 'string' ? copy[pattern] : options.regex && !report ? copy.searching :
        !report ? copy.loading : copy.matches + ' · ' + (position < 0 ? '' : (page * hitLimit + position + 1) + '/') + (page * hitLimit + matches.length) + (report.truncated ? literal ? '+' : '+ ' + copy.limit : '')}</span>
      {paged && !stale && <>
        <button type="button" disabled={busy || !page} onClick={() => changePage(page - 1)}>{copy.prevPage}</button>
        <span>{copy.page} {page + 1}</span>
        <button type="button" disabled={busy || !report?.truncated} onClick={() => changePage(page + 1)}>{copy.nextPage}</button>
      </>}
      {literal && !stale && !!matches.length && <>
        <button type="button" disabled={busy} aria-label={copy.previousHit} aria-keyshortcuts="Shift+F4"
          title={copy.previousHit + ' (Shift+F4)'} onClick={() => step(true)}><ChevronUp size={16} /></button>
        <button type="button" disabled={busy} aria-label={copy.nextHit} aria-keyshortcuts="F4"
          title={copy.nextHit + ' (F4)'} onClick={() => step(false)}><ChevronDown size={16} /></button>
      </>}
      {canReplace && <button type="button" aria-expanded={preview} onClick={() => {
        if (!review) exclude(new Set());
        setReplace({ matches, open: !preview });
      }}>{paged ? copy.reviewPage : copy.replace}</button>}
      <button type="button" aria-label={copy.close} onClick={close}><X /></button>
    </div>
    {literal && presetsOpen && storage && !stale && <SearchPresets key={storage} storage={storage} lang={lang}
      options={options} validFilters={!!scope && filtered} validSearch={!!options.query && !!report}
      restore={next => {
        update(next);
        setReplacement('');
        exclude(new Set());
        showPresets(false);
        showFilters(!!(next.include || next.exclude || next.scope !== 'project'));
        input.current?.focus();
      }} />}
    {literal && filtersOpen && <div className="code-search-filters">
      <select aria-label={copy.scope} value={options.scope ?? 'project'} onChange={event =>
        update({ scope: event.target.value as FindOptions['scope'] })}>
        <option value="project">{copy.project}</option>
        <option value="open">{copy.open}</option>
        <option value="current">{copy.current}</option>
      </select>
      <label>{copy.include}<input placeholder="src/**/*.py, *.R" value={options.include ?? ''} maxLength={256}
        onChange={event => update({ include: event.target.value })} /></label>
      <label>{copy.exclude}<input placeholder="vendor/, **/test_*.py" value={options.exclude ?? ''} maxLength={256}
        onChange={event => update({ exclude: event.target.value })} /></label>
      <button type="button" disabled={!filtered} onClick={() => update({ scope: 'project', include: '', exclude: '' })}>
        {copy.reset}
      </button>
      <small>{copy.help}</small>
    </div>}
    {!stale && literal && draft && <p>{copy.draft}</p>}
    {preview && <div>
      <textarea spellCheck={false} rows={replacement.includes('\n') ? 3 : 1} aria-label={copy.replacement} placeholder={copy.replacement} value={replacement} maxLength={1024}
        onChange={event => setReplacement(event.target.value)} />
      <MatchToggle label={paged ? copy.selectPage : copy.select} total={matches.length} selected={matches.length - excluded.size}
        toggle={checked => select(matches.keys(), checked)} />
      {changes && impact !== undefined ? <span>{copy.changes} · {changes.length} · {copy.results} · {impact}</span> :
        inserts.some((item, i) => item === undefined && !excluded.has(i)) ? copy.badGroup : copy.size}
      <button type="button" className="code-replace" disabled={busy || !changes?.length || impact === undefined}
        onClick={() => changes && apply(changes)}>{paged ? copy.applyPage : copy.apply}</button>
      <small>{options.regex ? copy.groups : copy.review}</small>
    </div>}
    {!stale && [...groups].map(([index, indices]) =>
      <section key={index} className="code-search-group">
        {preview && <MatchToggle label={files[index]!.name} total={indices.length}
          selected={indices.filter(i => !excluded.has(i)).length} toggle={checked => select(indices, checked)} />}
        <ol>{indices.map(i => {
          const { label, before, match, after } = matches[i]!;
          return <li key={i}>
            {preview && <input type="checkbox" aria-label={label} checked={!excluded.has(i)}
              onChange={event => select([i], event.target.checked)} />}
            <button type="button" disabled={busy} aria-current={position === i ? 'location' : undefined}
              ref={position === i ? currentRow : undefined} onClick={() => go(i)}>
              <b>{label}</b> <code>{before}<mark>{match || '│'}</mark>{after}</code>
              {preview && !excluded.has(i) && <code> → {inserts[i] === undefined ? copy.badGroup : inserts[i] ? <ins>{inserts[i]}</ins> : copy.remove}</code>}
            </button>
          </li>;
        })}</ol>
      </section>)}
  </section>;
}
