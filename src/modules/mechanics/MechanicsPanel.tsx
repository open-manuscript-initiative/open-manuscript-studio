import { useEffect, useRef, useState } from 'react';
import { ResearchPublicationPanel } from '../researchPublication/ResearchPublicationPanel';
import { mechanicsMetadataPublicationSource, mechanicsPublicationSource } from '../researchPublication/review';
import {
  downloadWorkspaceFile,
  downloadWorkspaceJson,
  newWorkspaceId,
  safeWorkspaceFileName,
} from '../disciplineWorkspace';
import {
  createMechanicsProject,
  editMechanicsProject,
  loadMechanicsProject,
  mechanicsSelection,
  parseMechanicsProject,
  projectWorkspace,
  readMechanicsRecovery,
  saveMechanicsProject,
  selectedMechanicsWorkspace,
  type MechanicsProject,
  type MechanicsSelection,
} from './project';
import { normalizeModuleLocale } from '../moduleLocale';
import { mechanicsCopy, type Copy } from './copy';
import { AnalysisEditor, ElasticPlot, NodalResults } from './ElasticPanel';
import { StrengthDiagram } from './StrengthDiagram';
import { BeamDiagram, TrussDiagram } from './Diagram';
import {
  calculate,
  cutStudy,
  columns,
  csv,
  example,
  groups,
  fmt,
  readStudy,
  limit,
  options,
  presets,
  report,
  type Group,
  type Preset,
  type Study,
  type Workspace,
} from './model';
import type { Problem } from './statics';
import '../disciplineWorkspaces.css';
import './mechanics.css';

function fields(g: Group, t: Copy) {
  return columns[g].map((c) => (c === 'type' || c === 'from' || c === 'to' ? t[c] : c));
}

function Editor({ study, change, t }: { study: Study; change: (s: Study) => void; t: Copy }) {
  function edit(i: number, rows: string[][]) {
    change({
      ...study,
      tables: study.tables.map((table, j) => (i === j ? rows : table)),
    });
  }
  return groups[study.kind].map((g, i) => {
    const rows = study.tables[i],
      labels = fields(g, t);
    return (
      <section key={g} className="discipline-workspace__section">
        <div className="discipline-workspace__section-title">
          <h2>{t[g]}</h2>
          {limit(g) > 1 && (
            <button
              type="button"
              disabled={rows.length >= limit(g)}
              aria-label={t.add + ' · ' + t[g]}
              onClick={() => edit(i, [...rows, columns[g].map((c) => (c === 'type' ? options(g)[0] : '0'))])}
            >
              + {t.add}
            </button>
          )}
        </div>
        {rows.map((row, j) => (
          <div className="mechanics-row" key={j}>
            {limit(g) > 1 && <strong>{j + 1}</strong>}
            {row.map((cell, k) => {
              const set = (v: string) =>
                edit(
                  i,
                  rows.map((r, n) => (j === n ? r.map((x, m) => (m === k ? v : x)) : r)),
                );
              return (
                <label key={k}>
                  {labels[k]}
                  {columns[g][k] === 'type' ? (
                    <select value={cell} onChange={(e) => set(e.target.value)}>
                      {options(g).map((v) => (
                        <option key={v} value={v}>
                          {t[v]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input value={cell} maxLength={32} onChange={(e) => set(e.target.value)} />
                  )}
                </label>
              );
            })}
            {limit(g) > 1 && (
              <button
                type="button"
                className="discipline-workspace__danger"
                title={t.remove}
                aria-label={t.remove + ' · ' + t[g] + ' ' + (j + 1)}
                onClick={() => {
                  if (g !== 'nodes')
                    return edit(
                      i,
                      rows.filter((_, n) => n !== j),
                    );
                  // Do not silently reconnect bars to renumbered joints.
                  const bars = study.tables[1]
                    .filter((pair) => !pair.some((s) => Number(s.replace(',', '.')) === j + 1))
                    .map((pair) =>
                      pair.map((s) =>
                        Number(s.replace(',', '.')) > j + 1 ? String(Number(s.replace(',', '.')) - 1) : s,
                      ),
                    );
                  change({
                    ...study,
                    tables: [rows.filter((_, n) => n !== j), bars],
                  });
                }}
              >
                ×
              </button>
            )}
          </div>
        ))}
      </section>
    );
  });
}

function Results({
  study,
  t,
  file,
  add,
}: {
  study: Study;
  t: Copy;
  file: string;
  add?: (study: Study) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  let r;
  try {
    r = calculate(study);
  } catch (e) {
    return <p role="alert">{t[(e as Error).message as Problem] || t.invalid}</p>;
  }
  const lines = report(r, t);
  function svg(deformed = false) {
    const node = box.current?.querySelectorAll('svg')[deformed ? 1 : 0];
    if (node)
      downloadWorkspaceFile(
        file + (deformed ? '-fem.svg' : '.svg'),
        new XMLSerializer().serializeToString(node),
        'image/svg+xml',
      );
  }
  return (
    <section className="discipline-workspace__section" ref={box}>
      <div className="discipline-workspace__section-title">
        <h2>{t.results}</h2>
        <div className="mechanics-actions">
          <button
            type="button"
            onClick={() => downloadWorkspaceFile(file + '.csv', csv(r), 'text/csv;charset=utf-8')}
          >
            {t.csv}
          </button>
          {r.kind !== 'space' && (
            <button type="button" onClick={() => svg()}>
              SVG
            </button>
          )}
        </div>
      </div>
      {r.kind === 'strength' && <StrengthDiagram data={r.data} t={t} />}
      {r.kind === 'beam' && (
        <BeamDiagram
          result={r}
          t={t}
          onSection={
            add &&
            ((x, right, depth) => {
              const point = depth === undefined ? '' : ' · 2z/h = ' + fmt(depth);
              const title =
                study.title.slice(0, 85) + ' · x = ' + fmt(x) + ' m · ' + (right ? t.right : t.left) + point;
              add(cutStudy(r, x, right, title, study.source, depth));
            })
          }
        />
      )}
      {r.kind === 'truss' && <TrussDiagram result={r} t={t} />}
      {r.kind === 'space' && <strong>R = ΣF M(O) = Σ(r × F + M)</strong>}
      {(r.kind === 'beam' || r.kind === 'truss') && r.fem && (
        <>
          <div className="discipline-workspace__section-title">
            <h2>{t.deformed}</h2>
            <button type="button" onClick={() => svg(true)}>
              FEM · SVG
            </button>
          </div>
          <ElasticPlot result={r} t={t} />
          <NodalResults result={r} t={t} />
        </>
      )}
      <output>{lines.join('\n')}</output>
      <p className="discipline-workspace__hint">{t.insert}</p>
    </section>
  );
}

function freshProject(t: Copy) {
  const first = example('beam', newWorkspaceId(), t.beam + ' 1');
  return createMechanicsProject({ selected: first.id, cases: [first] }, newWorkspaceId(), t.projectTitle);
}
function load(key: string, t: Copy) {
  const fallback = freshProject(t);
  try {
    return {
      project: loadMechanicsProject(window.localStorage, key, fallback),
      blocked: false,
    };
  } catch {
    // Preserve unreadable cache/legacy data. Full project export is still available.
    return { project: fallback, blocked: true };
  }
}

export function MechanicsPanel(props: { locale: string; storageKey: string }) {
  return <MechanicsWorkspace key={props.storageKey} {...props} />;
}

function MechanicsWorkspace({ locale, storageKey }: { locale: string; storageKey: string }) {
  const t = mechanicsCopy(normalizeModuleLocale(locale));
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (expanded) dialog.current?.showModal();
  }, [expanded]);
  const [initial] = useState(() => load(storageKey, t));
  const [project, setProject] = useState(initial.project);
  const projectRef = useRef(project);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  function replaceProject(next: MechanicsProject) {
    projectRef.current = next;
    setProject(next);
  }
  const w = projectWorkspace(project);
  const selection = mechanicsSelection(project);
  function set(next: Workspace | ((previous: Workspace) => Workspace), target = selection) {
    const old = projectRef.current;
    try {
      const current = selectedMechanicsWorkspace(old, target);
      replaceProject(editMechanicsProject(old, target, typeof next === 'function' ? next(current) : next));
      warn(false);
    } catch {
      warn(true);
    }
  }
  const [preset, choose] = useState<Preset>('beam');
  const [error, warn] = useState(false);
  const [failed, setFailed] = useState(initial.blocked);
  const input = useRef<HTMLInputElement>(null);
  const projectInput = useRef<HTMLInputElement>(null);
  const [blocked, setBlocked] = useState(initial.blocked);
  const study = w.cases.find((s) => s.id === w.selected)!;
  const file = safeWorkspaceFileName(study.title, 'mechanics');
  const full = w.cases.length >= 30;
  useEffect(() => {
    if (blocked || projectRef.current !== project) return;
    try {
      saveMechanicsProject(window.localStorage, storageKey, project);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [project, storageKey, blocked]);
  function change(s: Study) {
    set((old) => ({
      ...old,
      cases: old.cases.map((item) => (item.id === s.id ? s : item)),
    }));
  }
  function add(s: Study, target: MechanicsSelection = selection) {
    const id = newWorkspaceId();
    set(
      (old) => (old.cases.length >= 30 ? old : { ...old, selected: id, cases: [...old.cases, { ...s, id }] }),
      target,
    );
  }
  async function loadCase(f: File) {
    const target = selection;
    try {
      if (f.size > 256 * 1024) throw Error();
      const study = readStudy(JSON.parse(await f.text()));
      if (active.current) add(study, target);
    } catch {
      warn(true);
    }
  }
  function switchProject(next: MechanicsProject, target: MechanicsSelection) {
    selectedMechanicsWorkspace(projectRef.current, target);
    if (!window.confirm(t.switchProject)) return;
    // A project is only selected after a validated durable local cache write.
    // A failed write must leave the visible project and previous selector alone.
    saveMechanicsProject(window.localStorage, storageKey, next);
    replaceProject(next);
    setBlocked(false);
    setFailed(false);
    warn(false);
  }
  async function openProject(f: File) {
    const target = selection;
    try {
      if (f.size > 2 * 1024 * 1024) throw Error();
      const next = parseMechanicsProject(await f.text());
      if (active.current) switchProject(next, target);
    } catch {
      warn(true);
    }
  }
  const content = (
    <div className="discipline-workspace mechanics">
      <div className="mechanics-heading">
        {expanded && <strong>{study.title || t[study.kind]}</strong>}
        <button type="button" onClick={() => (expanded ? dialog.current?.close() : setExpanded(true))}>
          {expanded ? '× ' + t.close : '⤢ ' + t.expand}
        </button>
      </div>
      <div className="mechanics-actions">
        <label>
          {t.projectTitle}
          <input
            maxLength={1000}
            value={project.title}
            onChange={(e) => {
              const old = projectRef.current;
              try {
                selectedMechanicsWorkspace(old, selection);
                replaceProject({
                  ...old,
                  title: e.target.value,
                  updatedAt: new Date(Math.max(Date.now(), Date.parse(old.updatedAt))).toISOString(),
                });
              } catch {
                warn(true);
              }
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            try {
              switchProject(freshProject(t), selection);
            } catch {
              warn(true);
            }
          }}
        >
          {t.newProject}
        </button>
        <button type="button" onClick={() => projectInput.current?.click()}>
          {t.openProject}
        </button>
        <button
          type="button"
          onClick={() =>
            downloadWorkspaceJson(
              safeWorkspaceFileName(project.title, 'mechanics-project') + '.json',
              project,
            )
          }
        >
          {t.saveProject}
        </button>
        <input
          hidden
          ref={projectInput}
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void openProject(f);
            e.target.value = '';
          }}
        />
      </div>
      <div className="mechanics-actions">
        <label>
          {t.model}
          <select value={preset} onChange={(e) => choose(e.target.value as Preset)}>
            {presets.map((p) => (
              <option key={p} value={p}>
                {t[p]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={full}
          onClick={() => add(example(preset, '', t[preset] + ' ' + (w.cases.length + 1)))}
        >
          + {t.newCase}
        </button>
        <button type="button" disabled={full} onClick={() => input.current?.click()}>
          {t.open}
        </button>
        <input
          ref={input}
          hidden
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void loadCase(f);
            e.target.value = '';
          }}
        />
      </div>
      {error && <p role="alert">{t.invalid}</p>}
      {failed && <p role="alert">{t.stored}</p>}
      {blocked && (
        <button
          type="button"
          onClick={() => {
            try {
              const bytes = readMechanicsRecovery(window.localStorage, storageKey);
              if (bytes === null) throw Error();
              downloadWorkspaceFile('mechanics-recovery.json', bytes, 'application/json;charset=utf-8');
            } catch {
              warn(true);
            }
          }}
        >
          {t.recoverProject}
        </button>
      )}
      <section className="discipline-workspace__section">
        <div className="mechanics-actions">
          <label>
            {t[study.kind]} · {w.cases.length}/30
            <select
              aria-label={t.name}
              value={w.selected}
              onChange={(e) => set((old) => ({ ...old, selected: e.target.value }))}
            >
              {w.cases.map((s, i) => (
                <option key={s.id} value={s.id}>
                  {i + 1} · {s.title || t[s.kind]}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={full}
            onClick={() =>
              add({
                ...study,
                title: study.title.slice(0, 125) + ' · ' + t.duplicate,
              })
            }
          >
            {t.duplicate}
          </button>
          <button type="button" onClick={() => downloadWorkspaceJson(file + '.json', study)}>
            {t.save}
          </button>
          <button
            type="button"
            className="discipline-workspace__danger"
            disabled={w.cases.length === 1}
            onClick={() => {
              if (!window.confirm(t.confirm)) return;
              set((old) => {
                const cases = old.cases.filter((s) => s.id !== study.id);
                return { ...old, cases, selected: cases[0].id };
              });
            }}
          >
            {t.remove}
          </button>
        </div>
        <div className="discipline-workspace__grid">
          <label>
            {t.name}
            <input
              maxLength={150}
              value={study.title}
              onChange={(e) => change({ ...study, title: e.target.value })}
            />
          </label>
          <label>
            {t.source}
            <input
              maxLength={500}
              value={study.source}
              onChange={(e) => change({ ...study, source: e.target.value })}
            />
          </label>
        </div>
        <p className="discipline-workspace__hint">
          {study.kind === 'space'
            ? t.spaceHelp
            : study.kind === 'beam' || study.kind === 'truss'
              ? t.help
              : t[`${study.kind}Help`]}
        </p>
      </section>
      <div className="mechanics-layout">
        <div className="mechanics-fields">
          <AnalysisEditor study={study} change={change} t={t} />
          <Editor study={study} change={change} t={t} />
        </div>
        <div className="mechanics-output">
          <Results key={study.id} study={study} t={t} file={file} add={full ? undefined : add} />
          <ResearchPublicationPanel locale={locale} revision={project} disabled={blocked || failed}
            createSource={() => mechanicsPublicationSource(project)}
            createMetadataSource={() => mechanicsMetadataPublicationSource(project)}
            isCurrent={revision => active.current && projectRef.current === revision && !blocked && !failed} />
        </div>
      </div>
      <p>
        {t.note}{' '}
        <a
          href="https://se.sze.hu/images/Tart%C3%B3szerkezetek%20mechanik%C3%A1ja%20I.%20el%C5%91ad%C3%A1s.pdf"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t.ref} I ↗
        </a>{' '}
        <a
          href="https://se.sze.hu/images/Tart%C3%B3szerkezetek%20mechanik%C3%A1ja%20II.%20el%C5%91ad%C3%A1s.pdf"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t.ref} II ↗
        </a>
      </p>
    </div>
  );
  return (
    <>
      {!expanded && content}
      <dialog
        className="mechanics-dialog"
        ref={dialog}
        aria-label={study.title || t[study.kind]}
        onClose={() => setExpanded(false)}
      >
        {expanded && content}
      </dialog>
    </>
  );
}
