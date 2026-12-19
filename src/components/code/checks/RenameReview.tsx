import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowRight } from 'lucide-react';
import type { SourceUnit } from '../../../editor/codeDocument';
import type { RenameEdit, RenameReport } from '../../../model/codeRename';
import type { CodeTarget } from '../useCodeEditor';
import { withinBudget } from './project';
import { CheckSession } from './workerSession';

const en = {
  review: 'Review rename', cancel: 'Close preview', confirm: 'Rename and update references',
  hint: 'Update code block saves only this file. Review the rename to update local references too.',
  checking: 'Checking references…', empty: 'No matching static references found.',
  scope: 'Saves the open draft and the changes below together. Check computed paths manually.',
  conflict: 'This name would cause a duplicate, an ambiguous import or a different dependency. Choose another name.',
  incomplete: 'The scan was incomplete. Check syntax and project limits before retrying.',
  unsupported: 'Keep the extension and use a simple filename. Some references may need manual editing.',
  stale: 'The project changed. Reopen the editor before renaming.',
};
const hu: typeof en = {
  review: 'Átnevezés áttekintése', cancel: 'Előnézet bezárása', confirm: 'Átnevezés és hivatkozások frissítése',
  hint: 'A Kódblokk frissítése csak ezt a fájlt menti. A helyi hivatkozások frissítéséhez tekintsd át az átnevezést.',
  checking: 'Hivatkozások ellenőrzése…', empty: 'Nem találtam erre a fájlra mutató közvetlen hivatkozást.',
  scope: 'A megnyitott vázlatot és az alábbi módosításokat együtt mented. A kódban összeállított útvonalakat ellenőrizd kézzel.',
  conflict: 'Az új név ütközést, többértelmű importot vagy megváltozott függőséget okozna. Válassz másik nevet.',
  incomplete: 'Az ellenőrzés hiányos. Ellenőrizd a szintaxist és a Projekt méretkorlátait, majd próbáld újra.',
  unsupported: 'Tartsd meg a kiterjesztést, és használj egyszerű fájlnevet. Egyes hivatkozásokat kézzel kell javítani.',
  stale: 'A Projekt megváltozott. Átnevezés előtt nyisd meg újra a szerkesztőt.',
};
const de: typeof en = {
  review: 'Umbenennung prüfen', cancel: 'Vorschau schließen', confirm: 'Umbenennen und Verweise aktualisieren',
  hint: 'Codeblock aktualisieren speichert nur diese Datei. Prüfe die Umbenennung, um lokale Verweise anzupassen.',
  checking: 'Verweise werden geprüft…', empty: 'Keine passenden statischen Verweise gefunden.',
  scope: 'Der Entwurf und die folgenden Änderungen werden gemeinsam gespeichert. Prüfe dynamische Pfade manuell.',
  conflict: 'Der Name verursacht einen Konflikt, einen mehrdeutigen Import oder eine andere Abhängigkeit. Wähle einen anderen Namen.',
  incomplete: 'Prüfung unvollständig. Prüfe die Syntax und die Projektgrenzen.',
  unsupported: 'Behalte die Erweiterung und verwende einen einfachen Dateinamen. Manche Verweise erfordern eine manuelle Änderung.',
  stale: 'Das Projekt hat sich geändert. Öffne den Editor vor dem Umbenennen erneut.',
};

export function RenameReview({ files, previous, workspace, lang, busy, apply }: {
  files: SourceUnit[]; previous: string; workspace: NonNullable<NonNullable<CodeTarget>['workspace']>;
  lang: string; busy: boolean; apply: (edits: RenameEdit[]) => void;
}) {
  const copy = lang === 'hu' ? hu : lang === 'de' ? de : en;
  const current = useSyncExternalStore(workspace.subscribe, workspace.current);
  const [open, setOpen] = useState(false);
  const [last, setLast] = useState<{ files: SourceUnit[]; report: RenameReport }>();
  const report = last?.files === files ? last.report : undefined;

  // Reports are ordered, so each source prefix only needs to be scanned once.
  const lines = useMemo(() => {
    let owner = -1;
    let offset = 0;
    let line = 1;
    if (!Array.isArray(report)) return [];
    return report.map(({ index, from }) => {
      if (owner !== index) { owner = index; offset = 0; line = 1; }
      const source = files[index]!.source;
      while (offset < from) if (source[offset++] === '\n') line++;
      return line;
    });
  }, [files, report]);

  useEffect(() => {
    if (!open || !current) return;
    const controller = new AbortController();
    const session = new CheckSession(false);
    const timer = setTimeout(async () => {
      const result = withinBudget(files) ? await session.rename(files, previous, controller.signal) : undefined;
      if (!controller.signal.aborted) setLast({ files, report: result ?? 'incomplete' });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); session.dispose(); };
  }, [files, previous, open, current]);

  return <section className="code-rename" aria-label={copy.review}>
    <div>
      <button type="button" aria-expanded={open} disabled={busy || !current}
        onClick={() => { setOpen(!open); setLast(undefined); }}>{open ? copy.cancel : copy.review}</button>
      {open && <strong>{previous} → {files[0]!.name}</strong>}
      <span role="status">{!current ? copy.stale : !open ? copy.hint : !report ? copy.checking :
        typeof report === 'string' ? copy[report] : report.length ? copy.scope : copy.empty}</span>
    </div>
    {open && current && Array.isArray(report) && report.length > 0 && <>
      <ol>{report.map(({ index, from, before, after }, i) => {
        const file = files[index]!;
        return <li key={index + '-' + from}>
          <b>{file.name} · {lines[i]}</b>
          <code>{before}</code><ArrowRight size={14} aria-hidden="true" /><code>{after}</code>
        </li>;
      })}</ol>
      <button className="code-rename-apply" type="button" disabled={busy}
        onClick={() => apply(report)}>{copy.confirm}</button>
    </>}
  </section>;
}
