import { useTranslation } from '../i18n';
import type { OmiTableBlockData } from '../types/omi';
import type { TableCellPosition } from '../model/tableLayout';
import { mergeTableRectangle, splitTableRectangle, distributeTableColumns, setTableRangeRowSplit } from '../model/tableRangeGeometry';

const labels: Record<string, readonly string[]> = {
 en: ['Range geometry and pagination', 'Merge selected rectangle', 'Split selected merged cells', 'Distribute selected columns evenly', 'Keep selected rows together', 'Allow selected rows to split', 'Inherit row split policy', 'Merge keeps the top-left cell. Other cells must be empty and have no rich content. Select whole merged cells; merging across the header boundary is not allowed. Column and row operations affect entire physical columns and rows.'],
 hu: ['Tartománygeometria és tördelés', 'Kijelölt téglalap egyesítése', 'Kijelölt egyesített cellák felosztása', 'Kijelölt oszlopok egyenletes elosztása', 'Kijelölt sorok egyben tartása', 'Kijelölt sorok törésének engedélyezése', 'Sortörési szabály öröklése', 'Az egyesítés a bal felső cellát tartja meg. A többi cellának üresnek kell lennie, formázott tartalom nélkül. A teljes egyesített cellát jelöld ki; a fejléc és a törzs határa nem léphető át. Az oszlop- és sorműveletek teljes fizikai oszlopokra és sorokra vonatkoznak.'],
 de: ['Bereichsgeometrie und Seitenumbruch', 'Ausgewähltes Rechteck verbinden', 'Ausgewählte verbundene Zellen trennen', 'Ausgewählte Spalten gleichmäßig verteilen', 'Ausgewählte Zeilen zusammenhalten', 'Umbruch ausgewählter Zeilen erlauben', 'Zeilenumbruchregel erben', 'Beim Verbinden bleibt die linke obere Zelle erhalten. Andere Zellen müssen leer sein und dürfen keine Rich-Text-Inhalte enthalten. Verbundene Zellen vollständig auswählen; die Kopfzeilengrenze darf nicht überschritten werden. Spalten- und Zeilenoperationen betreffen ganze physische Spalten und Zeilen.'],
};

export function TableRangeGeometryPanel({ table, start, end, onChange, onSplit }: {
  table: OmiTableBlockData; start: TableCellPosition; end: TableCellPosition;
  onChange: (table: OmiTableBlockData) => void; onSplit: (table: OmiTableBlockData) => void;
}) {
  const { locale } = useTranslation();
  const c = labels[locale] ?? labels.en!;
  const operations = {
    merge: mergeTableRectangle(table, start, end),
    split: splitTableRectangle(table, start, end),
    distribute: distributeTableColumns(table, start, end),
  };
  function rowPolicy(policy: 'inherit' | 'keep' | 'allow') {
    const next = setTableRangeRowSplit(table, start, end, policy);
    if (next) onChange(next);
  }
  return <section className="omi-table-range-geometry" aria-label={c[0]}>
    <h4>{c[0]}</h4>
    <div className="omi-table-actions">
      <button type="button" disabled={!operations.merge} onClick={() => { if (operations.merge) onChange(operations.merge); }}>{c[1]}</button>
      <button type="button" disabled={!operations.split} onClick={() => { if (operations.split) onSplit(operations.split); }}>{c[2]}</button>
      <button type="button" disabled={!operations.distribute} onClick={() => { if (operations.distribute) onChange(operations.distribute); }}>{c[3]}</button>
      <button type="button" onClick={() => rowPolicy('keep')}>{c[4]}</button>
      <button type="button" onClick={() => rowPolicy('allow')}>{c[5]}</button>
      <button type="button" onClick={() => rowPolicy('inherit')}>{c[6]}</button>
    </div>
    <small>{c[7]}</small>
  </section>;
}
