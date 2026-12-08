import { getCatalogSurface } from '../i18n/catalogSurface';
import { useCallback, useEffect, useRef, useState } from 'react';
import { requestStudioApi } from '../services/authApi';
import type {
  PublicationLayoutCommand,
  projectStoredPublicationLayout,
} from '../services/publicationLayoutCommand';

type Layout = ReturnType<typeof projectStoredPublicationLayout>['layout'];
interface Snapshot {
  revisionId: string;
  baselineDigest: string;
  stateVersion: number;
  layout: Layout;
}
const labels = {
  en: {
    title: 'Shared publication layout',
    download: 'Download baseline revision with saved layout (.omi)',
    downloadScope: 'This file uses the displayed base revision. Later manuscript edits are not included.',
    initialize: 'Start from the shared revision',
    checkpoint: 'Save a manuscript version and retry once the shared copy has updated.',
    object: 'Layout object',
    property: 'Property',
    value: 'Value',
    save: 'Save change',
    revision: 'Revision',
    row: 'Row',
    column: 'Column',
    empty: 'No shared layout objects',
    stale: 'A newer revision is available. Review it before saving.',
    reload: 'Review latest version',
    saved: 'Saved',
    table: 'Table',
    width: 'Width',
    height: 'Height',
    rotation: 'Rotation',
    fontSize: 'Font size',
    cell: 'Cell text',
    position: 'Position',
  },
  hu: {
    title: 'Közös kiadványtördelés',
    download: 'Alapváltozat letöltése a mentett tördeléssel (.omi)',
    downloadScope: 'A fájl a fent jelzett alapváltozatra épül. A kézirat későbbi módosításai nem kerülnek bele.',
    initialize: 'Kezdés a megosztott változatból',
    checkpoint: 'Mentsd a kézirat változatát, és a megosztott példány frissülése után próbáld újra.',
    object: 'Tördelési elem',
    property: 'Tulajdonság',
    value: 'Érték',
    save: 'Módosítás mentése',
    revision: 'Változat',
    row: 'Sor',
    column: 'Oszlop',
    empty: 'Nincsenek megosztott tördelési elemek',
    stale: 'Újabb változat érhető el. Mentés előtt ellenőrizd.',
    reload: 'Legújabb változat megtekintése',
    saved: 'Mentve',
    table: 'Táblázat',
    width: 'Szélesség',
    height: 'Magasság',
    rotation: 'Elforgatás',
    fontSize: 'Betűméret',
    cell: 'Cellaszöveg',
    position: 'Pozíció',
  },
  de: {
    title: 'Gemeinsamer Publikationssatz',
    download: 'Basisrevision mit gespeichertem Satz herunterladen (.omi)',
    downloadScope: 'Die Datei beruht auf der angezeigten Basisrevision. Spätere Änderungen am Manuskript sind nicht enthalten.',
    initialize: 'Mit geteilter Revision beginnen',
    checkpoint: 'Speichere eine Manuskriptversion und versuche es nach Aktualisierung der geteilten Kopie erneut.',
    object: 'Satzobjekt',
    property: 'Eigenschaft',
    value: 'Wert',
    save: 'Änderung speichern',
    revision: 'Revision',
    row: 'Zeile',
    column: 'Spalte',
    empty: 'Keine gemeinsamen Satzobjekte',
    stale: 'Eine neuere Version ist verfügbar. Bitte vor dem Speichern prüfen.',
    reload: 'Neueste Version ansehen',
    saved: 'Gespeichert',
    table: 'Tabelle',
    width: 'Breite',
    height: 'Höhe',
    rotation: 'Drehung',
    fontSize: 'Schriftgröße',
    cell: 'Zelltext',
    position: 'Position',
  },
};
type Field = {
  key: string;
  label: string;
  value: string | number;
  command: (value: string) => PublicationLayoutCommand;
};
function fieldsFor(
  layout: Layout,
  object: string,
  row: number,
  col: number,
  t: typeof labels.en,
): Field[] {
  const frame = layout.frames?.frames.find((item) => 'frame:' + item.id === object);
  if (frame)
    return (['xMm', 'yMm', 'widthMm', 'heightMm', 'rotation'] as const).map((key, i) => ({
      key,
      label: [
        t.position + ' X (mm)',
        t.position + ' Y (mm)',
        t.width + ' (mm)',
        t.height + ' (mm)',
        t.rotation + ' (°)',
      ][i]!,
      value: frame[key],
      command: (value) => ({ kind: 'frame', id: frame.id, property: key, value: Number(value) }),
    }));
  const master = layout.pages?.styles.find((item) => 'page:' + item.id === object);
  if (master)
    return (['width', 'height'] as const).map((key, i) => ({
      key,
      label: (i === 0 ? t.width : t.height) + ' (mm)',
      value: master.page[key],
      command: (value) => ({ kind: 'page', id: master.id, property: key, value: Number(value) }),
    }));
  const style = layout.styles?.items.find((item) => 'style:' + item.id === object);
  if (style)
    return [
      {
        key: 'fontSize',
        label: t.fontSize + ' (pt)',
        value: style.properties.fontSize ?? '',
        command: (value) => ({
          kind: 'style',
          id: style.id,
          property: 'fontSize',
          value: value === '' ? null : Number(value),
        }),
      },
    ];
  const table = layout.tables?.find((item) => 'cell:' + item.blockId === object);
  const cell = table?.table.cells[row]?.[col];
  if (
    !table ||
    cell === undefined ||
    Object.hasOwn(table.table.cellContent ?? {}, row + ':' + col) ||
    table.table.cellMerges?.some(
      (m) =>
        row >= m.row &&
        row < m.row + m.rowSpan &&
        col >= m.column &&
        col < m.column + m.colSpan &&
        (row !== m.row || col !== m.column),
    )
  )
    return [];
  return [
    {
      key: 'text',
      label: t.cell,
      value: cell,
      command: (value) => ({ kind: 'cell', id: table.blockId, row, column: col, value }),
    },
  ];
}

export function SharedPublicationLayout({
  documentId,
  owner,
  locale,
}: {
  documentId: string;
  owner: boolean;
  locale: string;
}) {
  const fallback = labels[locale === 'hu' || locale === 'de' ? locale : 'en'];
  const t = { ...fallback, ...getCatalogSurface(locale, 'interface', 'sharedPublicationLayoutT') };
  const url = '/api/v1/collaboration/documents/' + encodeURIComponent(documentId) + '/publication-layout';
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const current = useRef<Snapshot | null>(null);
  const [message, setMessage] = useState('');
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [object, setObject] = useState(''),
    [property, setProperty] = useState('');
  const [row, setRow] = useState(0),
    [col, setCol] = useState(0);
  const [draft, setDraft] = useState<{ value: string; base: Snapshot } | null>(null);
  const session = useRef<AbortController | null>(null);
  const accept = (data: Snapshot) => {
    if (
      current.current?.baselineDigest === data.baselineDigest &&
      current.current.stateVersion > data.stateVersion
    )
      return;
    current.current = data;
    setSnapshot(data);
    setMissing(false);
  };
  const failed = useCallback((error: unknown) => {
    const status = (error as { status?: number })?.status;
    if (status === 403 || status === 401 || status === 404) {
      current.current = null;
      setSnapshot(null);
      setDraft(null);
      setMissing(status === 404);
    }
    setMessage((error as {code?: string})?.code === 'PUBLICATION_SOURCE_CHANGED'
      ? t.checkpoint : error instanceof Error ? error.message : String(error));
  }, [t.checkpoint]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    session.current = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      const known = current.current;
      const query = known ? '?version=' + known.stateVersion + '&digest=' + known.baselineDigest : '';
      try {
        const data = await requestStudioApi<Snapshot | { unchanged: true }>(url + query, {
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!controller.signal.aborted && !('unchanged' in data)) {
          accept(data);
          setMessage('');
        }
      } catch (error) {
        if (!controller.signal.aborted) failed(error);
      }
      if (!controller.signal.aborted) timer = setTimeout(read, 5000);
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
      session.current = null;
      current.current = null;
    };
  }, [open, url, failed]);
  const objects = snapshot
    ? [
        ...(snapshot.layout.frames?.frames ?? [])
          .filter((f) => !f.autoGenerated)
          .map((f) => ['frame:' + f.id, f.name]),
        ...(snapshot.layout.pages?.styles ?? []).map((p) => ['page:' + p.id, p.name]),
        ...(snapshot.layout.styles?.items ?? []).map((s) => ['style:' + s.id, s.name]),
        ...(snapshot.layout.tables ?? []).map((s, i) => ['cell:' + s.blockId, t.table + ' ' + (i + 1)]),
      ]
    : [];
  const active = objects.find((o) => o[0] === object)?.[0] ?? objects[0]?.[0] ?? '';
  const table = snapshot?.layout.tables?.find((item) => 'cell:' + item.blockId === active)?.table;
  const fields = snapshot ? fieldsFor(snapshot.layout, active, row, col, t) : [];
  const field = fields.find((f) => f.key === property) ?? fields[0];
  const stale =
    draft &&
    (draft.base.stateVersion !== snapshot?.stateVersion ||
      draft.base.baselineDigest !== snapshot?.baselineDigest);
  async function download() {
    const controller = session.current;
    if (!snapshot || busy || draft || !controller) return;
    setBusy(true);
    setMessage('');
    try {
      const { exportSharedPublicationLayout } = await import('../services/sharedPublicationLayoutExport');
      const result = await exportSharedPublicationLayout(documentId, snapshot);
      // Recheck the revision and the active membership after the package build.
      const check = await requestStudioApi<Snapshot | { unchanged: true }>(
        url + '?version=' + snapshot.stateVersion + '&digest=' + snapshot.baselineDigest,
        { signal: controller.signal, cache: 'no-store' },
      );
      if (controller.signal.aborted) return;
      if ('unchanged' in check) {
        const { downloadBlobInBrowser } = await import('../services/browserBlobDownload');
        if (!controller.signal.aborted) downloadBlobInBrowser(result.blob, result.fileName);
      } else {
        accept(check);
        setMessage(t.stale);
      }
    } catch (error) {
      if (!controller.signal.aborted) failed(error);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  async function save(provision: boolean) {
    const controller = session.current;
    if (!controller || busy || (!provision && (!draft || !field || stale))) return;
    setBusy(true);
    setMessage('');
    const init = { signal: controller.signal, headers: { 'Content-Type': 'application/json' } };
    try {
      if (provision) await requestStudioApi(url + '/baseline', { ...init, method: 'POST', body: '{}' });
      const data = provision
        ? await requestStudioApi<Snapshot>(url, init)
        : await requestStudioApi<Snapshot>(url, {
            ...init,
            method: 'PATCH',
            body: JSON.stringify({
              revisionId: draft!.base.revisionId,
              baselineDigest: draft!.base.baselineDigest,
              stateVersion: draft!.base.stateVersion,
              command: field!.command(draft!.value),
            }),
          });
      if (!controller.signal.aborted) {
        accept(data);
        setDraft(null);
        setMessage(t.saved);
      }
    } catch (error) {
      if (!controller.signal.aborted) failed(error);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <details
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (!e.currentTarget.open) {
          setSnapshot(null);
          setDraft(null);
          setBusy(false);
          setMessage('');
          setMissing(false);
        }
      }}
    >
      <summary>{t.title}</summary>
      {open && (
        <fieldset disabled={busy}>
          {owner && missing && (
            <button type="button" onClick={() => void save(true)}>
              {t.initialize}
            </button>
          )}
          {snapshot && (
            <>
              <p>
                {t.revision} {snapshot.revisionId} · {snapshot.stateVersion}
              </p>
              <p>{t.downloadScope}</p>
              <button type="button" disabled={Boolean(draft)} onClick={() => void download()}>{t.download}</button>
              {objects.length ? (
                <label>
                  {t.object}
                  <select
                    value={active}
                    onChange={(e) => {
                      setObject(e.target.value);
                      setProperty('');
                      setRow(0);
                      setCol(0);
                      setDraft(null);
                    }}
                  >
                    {objects.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p>{t.empty}</p>
              )}
              {table && (
                <>
                  {(
                    [
                      ['row', t.row, row, table.cells.length, setRow],
                      ['column', t.column, col, table.cells[row]?.length ?? 0, setCol],
                    ] as const
                  ).map(([id, label, n, max, set]) => (
                    <label key={id}>
                      {label}
                      <input
                        type="number"
                        min={1}
                        max={max}
                        value={n + 1}
                        onChange={(e) => {
                          set(Math.min(max, Math.max(1, Number(e.target.value) || 1)) - 1);
                          setDraft(null);
                        }}
                      />
                    </label>
                  ))}
                </>
              )}
              {field && (
                <>
                  <label>
                    {t.property}
                    <select
                      value={field.key}
                      onChange={(e) => {
                        setProperty(e.target.value);
                        setDraft(null);
                      }}
                    >
                      {fields.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t.value}
                    <input
                      type={field.key === 'text' ? 'text' : 'number'}
                      step="any"
                      value={draft?.value ?? field.value}
                      onChange={(e) =>
                        setDraft({ value: e.target.value, base: draft?.base ?? snapshot })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    disabled={
                      !draft ||
                      Boolean(stale) ||
                      (field.key !== 'fontSize' && field.key !== 'text' && draft.value.trim() === '')
                    }
                    onClick={() => void save(false)}
                  >
                    {t.save}
                  </button>
                </>
              )}
              {stale && (
                <p>
                  {t.stale}{' '}
                  <button type="button" onClick={() => setDraft(null)}>
                    {t.reload}
                  </button>
                </p>
              )}
            </>
          )}
          <output aria-live="polite">{message}</output>
        </fieldset>
      )}
    </details>
  );
}
