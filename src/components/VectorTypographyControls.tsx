import { useState, type Ref } from 'react';
import { ChevronLeft, ChevronRight, PenTool } from 'lucide-react';
import type { VectorElementInfo } from '../services/vectorDocumentEditing';
import { VECTOR_FONT_MAX_GLYPHS, type LetterPosition } from '../services/vectorFontOutlineProtocol';
import { OUTLINE_LAYOUT, type LetterLayout } from '../services/vectorTypography';
import type { getVectorTypographyCopy } from '../i18n/vectorTypography';

type Copy = ReturnType<typeof getVectorTypographyCopy>;

function LetterFields({ copy, current, onApply }: {
  copy: Copy; current: LetterPosition; onApply(position: LetterPosition): void;
}) {
  const [values, setValues] = useState({ dx: String(current.dx), rise: String(current.rise), angle: String(current.angle) });
  const position = { dx: Number(values.dx), rise: Number(values.rise), angle: Number(values.angle) };
  const valid = Object.values(values).every(v => v.trim() && Math.abs(Number(v)) <= 1_000_000);
  const changed = current.dx !== position.dx || current.rise !== position.rise || current.angle !== position.angle;
  return <>
    <div className="vector-property-grid">
      {(['dx', 'rise', 'angle'] as const).map(key => <label key={key}>{copy[key]}
        <input type="number" step="any" value={values[key]} onChange={event => setValues({ ...values, [key]: event.target.value })} />
      </label>)}
    </div>
    <button type="button" disabled={!valid || !changed} onClick={() => onApply(position)}>{copy.apply}</button>
  </>;
}

export function LetterControls({ layout, copy, onChange }: {
  layout: LetterLayout; copy: Copy; onChange(index: number, position: LetterPosition | null): void;
}) {
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, layout.characters.length - 1);
  const current = layout.positions[index]!;
  const adjusted = layout.positions.some(p => p.dx || p.rise || p.angle);
  return <div className="vector-letter-controls" role="group" aria-label={copy.letters}>
    <strong>{copy.letters}</strong>
    <div className="vector-character-picker">
      <button type="button" aria-label={copy.previous} title={copy.previous} disabled={!index}
        onClick={() => setSelected(index - 1)}><ChevronLeft size={16} aria-hidden="true" /></button>
      <select aria-label={copy.character} value={index} onChange={event => setSelected(Number(event.target.value))}>
        {layout.characters.map((letter, i) => <option key={i} value={i}>
          {i + 1} · {letter.trim() ? letter : copy.space}
        </option>)}
      </select>
      <button type="button" aria-label={copy.next} title={copy.next} disabled={index >= layout.characters.length - 1}
        onClick={() => setSelected(index + 1)}><ChevronRight size={16} aria-hidden="true" /></button>
    </div>
    <LetterFields key={[index, current.dx, current.rise, current.angle].join(':')} copy={copy}
      current={current} onApply={value => onChange(index, value)} />
    {adjusted && <button type="button" onClick={() => onChange(index, null)}>{copy.reset}</button>}
    <small className="image-editor-hint">{copy.hint}</small>
  </div>;
}

export function outlinedGroup(elements: VectorElementInfo[], selected?: VectorElementInfo) {
  const group = selected?.tag === 'g' ? selected : selected?.attributes['data-omi-glyph-index']
    ? elements.find(item => item.id === selected.parentId) : undefined;
  return group?.tag === 'g' && group.attributes['data-omi-source-text'] !== undefined ? group : undefined;
}

export function GlyphControls({ copy, group, elements, selected, panel, onSelect, onRestore }: {
  copy: Copy; group: VectorElementInfo; elements: VectorElementInfo[]; selected: string;
  panel: Ref<HTMLDivElement>; onSelect(id: string): void; onRestore(): void;
}) {
  const [confirm, setConfirm] = useState(false);
  const children = elements.filter(el => el.parentId === group.id);
  const paths = children.filter(el => el.tag === 'path' && el.attributes['data-omi-glyph-index']);
  if (!paths.length || paths.length > VECTOR_FONT_MAX_GLYPHS) return null;
  const canRestore = group.attributes[OUTLINE_LAYOUT] === '1' && !group.isLayer && !group.locked &&
    !group.hidden && children.length === paths.length && !paths.some(child => child.locked || child.hidden);
  return <div className="vector-glyph-controls vector-letter-controls" ref={panel} tabIndex={-1}>
    <strong><PenTool size={14} aria-hidden="true" /> {copy.glyphs}</strong>
    <small>{group.attributes['data-omi-font-family']}</small>
    <div className="vector-glyph-picker" role="group" aria-label={copy.glyphs}>
      {paths.map((path, i) => {
        const character = path.attributes['data-omi-character'] ?? '';
        const letter = character.length <= 2 && [...character].length === 1 ? character : String(i + 1);
        const index = Number(path.attributes['data-omi-character-index']);
        const number = Number.isInteger(index) && index >= 1 && index <= VECTOR_FONT_MAX_GLYPHS ? index : i + 1;
        const label = copy.edit + ' ' + number + ' · ' + letter;
        return <button type="button" key={path.id} aria-label={label} title={label} disabled={path.locked || path.hidden}
          aria-pressed={selected === path.id} onClick={() => onSelect(path.id)}>{letter}</button>;
      })}
    </div>
    {selected !== group.id && <button type="button" onClick={() => onSelect(group.id)}>{copy.group}</button>}
    {canRestore && (confirm ? <>
      <small role="alert">{copy.warning}</small>
      <div className="vector-editor-toolbar">
        <button type="button" onClick={() => setConfirm(false)}>{copy.cancel}</button>
        <button type="button" onClick={onRestore}>{copy.confirm}</button>
      </div>
    </> : <button type="button" onClick={() => setConfirm(true)}>{copy.restore}</button>)}
  </div>;
}
