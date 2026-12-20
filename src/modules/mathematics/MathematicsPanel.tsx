import { normalizeModuleLocale } from '../moduleLocale';
import { getResearchModuleCopyByLocale } from '../moduleTranslationCatalog';
import { useState } from 'react';
import { stageInsertBlocks } from '../../app/visualBlockActions';
import { useStudioStore } from '../../app/useStudioStore';
import { renderLatexMath } from '../../model/equationRendering';
import { FunctionPlotEditor } from '../../components/FunctionPlotEditor';
import { plotCopy } from '../../i18n/functionPlot';
import { createChartBlock, createEquationBlock } from '../../model/visualBlocks';
import { EquationEditor } from './EquationEditor';

interface Props { locale: string; sectionId?: string; gapIndex?: number; onInserted?: () => void }

export function MathematicsPanel({ locale, sectionId, gapIndex, onInserted }: Props) {
  const [plot, setPlot] = useState(false);
  const modes = plotCopy(locale);
  const [latex, setLatex] = useState('');
  const [label, setLabel] = useState('');
  const [caption, setCaption] = useState('');
  const [failed, setFailed] = useState(false);
  const manuscript = useStudioStore((state) => state.manuscript);
  const selectedSectionId = useStudioStore((state) => state.selectedSectionId);
  const target = manuscript.sections.find((section) => section.id === (sectionId ?? selectedSectionId))
    ?? (sectionId ? undefined : manuscript.sections[0]);
  const language = normalizeModuleLocale(locale);
  const copy = getResearchModuleCopyByLocale('mathematics-panel/copy')[language];

  function insert() {
    if (!target || renderLatexMath(latex).error) return;
    const inserted = stageInsertBlocks(target.id, gapIndex ?? target.blocks.length,
      [createEquationBlock(latex, { label, caption })], 'Inserted mathematical equation');
    setFailed(!inserted);
    if (inserted) { setLatex(''); setLabel(''); setCaption(''); onInserted?.(); }
  }

  return <div className="discipline-workspace">
    <div className="omi-plot-presets">
      <button type="button" aria-pressed={!plot} onClick={() => setPlot(false)}>{modes.back}</button>
      <button type="button" aria-pressed={plot} onClick={() => setPlot(true)}>{modes.plot}</button>
    </div>
    {plot ? <FunctionPlotEditor locale={locale} disabled={!target} onApply={visual => {
      if (!target) return;
      const inserted = stageInsertBlocks(target.id, gapIndex ?? target.blocks.length,
        [createChartBlock(visual.cells, visual)], 'Inserted function plot');
      setFailed(!inserted);
      if (inserted) onInserted?.();
    }} /> : <>
    <EquationEditor value={latex} onChange={setLatex} locale={locale} />
    <div className="omi-equation-meta">
      <label>{copy.label}<input value={label} onChange={(event) => setLabel(event.target.value)} /></label>
      <label>{copy.caption}<input value={caption} onChange={(event) => setCaption(event.target.value)} /></label>
    </div>
    <button type="button" disabled={!target || Boolean(renderLatexMath(latex).error)} onClick={insert}>{copy.insert}</button>
    </>}
    {!target && <p>{copy.noSection}</p>}
    {failed && <p role="alert">{copy.failed}</p>}
  </div>;
}
