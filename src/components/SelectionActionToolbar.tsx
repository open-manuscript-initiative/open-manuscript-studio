import { getCatalogSurface } from '../i18n/catalogSurface';
import type { Editor } from '@tiptap/core';
import {
  useMemo,
  useState,
  type MouseEvent,
} from 'react';

import { useStudioStore } from '../app/useStudioStore';
import { getTopLevelBlockFromResolvedPosition } from '../editor/continuousManuscriptDocument';
import { useTranslation, tCatalog } from '../i18n';
import {
  createManualIndexEntry,
  DEFAULT_INDEX_ID,
  getDocumentIndexDefinitions,
} from '../model/indexing';

interface SelectionActionToolbarProps {
  editor: Editor;
  citationLabel: string;
  noteLabel: string;
  crossReferenceLabel: string;
  translateLabel?: string;
  assistantLabel?: string;
  textToTableLabel?: string;
  onCitation?: () => void;
  onNote?: () => void;
  onCrossReference?: () => void;
  onTranslate?: () => void;
  onAssistant?: () => void;
  onTextToTable?: (delimiter?: string) => void;
}

const indexLabels: Record<string, { action: string; choose: string }> = {
  en: { action: 'Add to index', choose: 'Index' },
  hu: { action: 'Mutatóba', choose: 'Mutató' },
  de: { action: 'Zum Register', choose: 'Register' },
};

const clipboardLabels: Record<string, { cut: string; copy: string }> = {
  en: { cut: 'Cut', copy: 'Copy' },
  hu: { cut: 'Kivágás', copy: 'Másolás' },
  de: { cut: 'Ausschneiden', copy: 'Kopieren' },
};

type TextTableDelimiterMode = 'auto' | 'tab' | 'semicolon' | 'comma' | 'space' | 'custom';

const textTableLabels: Record<string, {
  delimiter: string;
  auto: string;
  tab: string;
  semicolon: string;
  comma: string;
  space: string;
  custom: string;
  customCharacter: string;
}> = {
  en: {
    delimiter: 'Column separator',
    auto: 'Auto',
    tab: 'Tab',
    semicolon: 'Semicolon',
    comma: 'Comma',
    space: 'Space',
    custom: 'Custom',
    customCharacter: 'Custom separator',
  },
  hu: {
    delimiter: 'Oszlopelválasztó',
    auto: 'Automatikus',
    tab: 'Tabulátor',
    semicolon: 'Pontosvessző',
    comma: 'Vessző',
    space: 'Szóköz',
    custom: 'Egyéni',
    customCharacter: 'Egyéni elválasztó',
  },
  de: {
    delimiter: 'Spaltentrenner',
    auto: 'Automatisch',
    tab: 'Tabulator',
    semicolon: 'Semikolon',
    comma: 'Komma',
    space: 'Leerzeichen',
    custom: 'Benutzerdefiniert',
    customCharacter: 'Benutzerdefiniertes Trennzeichen',
  },
};

export function SelectionActionToolbar({
  editor,
  citationLabel,
  noteLabel,
  crossReferenceLabel,
  translateLabel,
  assistantLabel,
  textToTableLabel,
  onCitation,
  onNote,
  onCrossReference,
  onTranslate,
  onAssistant,
  onTextToTable,
}: SelectionActionToolbarProps) {
  const { locale } = useTranslation();
  const manuscript = useStudioStore((state) => state.manuscript);
  const language = locale.toLowerCase().split('-')[0];
  const indexCopy = getCatalogSurface(language, 'interface', 'selectionActionToolbarIndexLabels') ?? indexLabels[language] ?? indexLabels.en;
  const clipboardCopy = getCatalogSurface(language, 'interface', 'selectionActionToolbarClipboardLabels') ?? clipboardLabels[language] ?? clipboardLabels.en;
  const textTableCopy = getCatalogSurface(language, 'interface', 'selectionActionToolbarTextTableLabels') ?? textTableLabels[language] ?? textTableLabels.en;
  const indexDefinitions = useMemo(
    () => getDocumentIndexDefinitions({
      locale,
      indexDefinitions: manuscript.indexDefinitions,
      entries: manuscript.indexEntries,
    }),
    [locale, manuscript.indexDefinitions, manuscript.indexEntries],
  );
  const [selectedIndexId, setSelectedIndexId] = useState(DEFAULT_INDEX_ID);
  const [textTableDelimiterMode, setTextTableDelimiterMode] = useState<TextTableDelimiterMode>('auto');
  const [customTextTableDelimiter, setCustomTextTableDelimiter] = useState('');
  const effectiveIndexId = indexDefinitions.some(
    (definition) => definition.id === selectedIndexId,
  )
    ? selectedIndexId
    : (indexDefinitions[0]?.id ?? DEFAULT_INDEX_ID);
  const { from, to } = editor.state.selection;

  if (from === to) return null;

  const preserveSelection = (event: MouseEvent<HTMLElement>) => event.preventDefault();

  const runClipboardAction = async (action: 'copy' | 'cut') => {
    editor.commands.focus();

    // Keep the system clipboard as the destination even when Studio suppresses
    // the native mobile text-selection action menu. execCommand uses the
    // WebView/browser clipboard pipeline and preserves rich editor markup.
    if (typeof document.execCommand === 'function' && document.execCommand(action)) return;

    const { from, to } = editor.state.selection;
    if (from === to) return;
    const text = editor.state.doc.textBetween(from, to, '\n');
    try {
      await navigator.clipboard.writeText(text);
      if (action === 'cut') editor.chain().focus().deleteSelection().run();
    } catch {
      // If clipboard permissions are unavailable, leave the document intact.
    }
  };

  const addIndexEntry = () => {
    const { from, to } = editor.state.selection;
    if (from === to) return;
    const selectedText = editor.state.doc.textBetween(from, to, ' ').trim();
    if (!selectedText) return;
    const activeBlock = getTopLevelBlockFromResolvedPosition(editor.state.selection.$from);
    const blockId = activeBlock?.blockId
      ?? editor.view.dom.getAttribute('data-block-id');
    if (!blockId) return;
    const targetTextOffset = editor.state.doc.textBetween(
      activeBlock?.start ?? 0,
      from,
      ' ',
    ).length;
    const selectedDefinition = indexDefinitions.find((item) => item.id === effectiveIndexId);

    const entry = createManualIndexEntry({
      term: selectedText,
      targetText: selectedText,
      targetTextOffset,
      targetBlockId: blockId,
      indexId: effectiveIndexId,
      kind: selectedDefinition?.kind ?? 'index',
    });

    useStudioStore.setState((state) => ({
      manuscript: {
        ...state.manuscript,
        indexDefinitions: state.manuscript.indexDefinitions?.length
          ? state.manuscript.indexDefinitions
          : indexDefinitions,
        indexEntries: [...(state.manuscript.indexEntries ?? []), entry],
        updatedAt: new Date().toISOString(),
      },
    }));
    editor.commands.setTextSelection(to);
    editor.commands.focus();
  };

  return (
    <div className="omi-selection-action-toolbar" role="group" aria-label={tCatalog("/uncataloguedUi/components-selectionactiontoolbar/selection-actions-292f133")}>
      <button type="button" onMouseDown={preserveSelection} onClick={() => void runClipboardAction('cut')}>{clipboardCopy.cut}</button>
      <button type="button" onMouseDown={preserveSelection} onClick={() => void runClipboardAction('copy')}>{clipboardCopy.copy}</button>
      <select
        aria-label={indexCopy.choose}
        value={effectiveIndexId}
        onMouseDown={preserveSelection}
        onChange={(event) => setSelectedIndexId(event.target.value)}
      >
        {indexDefinitions.map((definition) => (
          <option key={definition.id} value={definition.id}>{definition.title}</option>
        ))}
      </select>
      <button type="button" onMouseDown={preserveSelection} onClick={addIndexEntry}>{indexCopy.action}</button>
      {onTextToTable ? (
        <span className="omi-selection-table-conversion">
          <select
            aria-label={textTableCopy.delimiter}
            value={textTableDelimiterMode}
            onChange={(event) =>
              setTextTableDelimiterMode(event.target.value as TextTableDelimiterMode)
            }
          >
            <option value="auto">{textTableCopy.auto}</option>
            <option value="tab">{textTableCopy.tab}</option>
            <option value="semicolon">{textTableCopy.semicolon}</option>
            <option value="comma">{textTableCopy.comma}</option>
            <option value="space">{textTableCopy.space}</option>
            <option value="custom">{textTableCopy.custom}</option>
          </select>
          {textTableDelimiterMode === 'custom' ? (
            <input
              aria-label={textTableCopy.customCharacter}
              value={customTextTableDelimiter}
              maxLength={1}
              inputMode="text"
              onChange={(event) => setCustomTextTableDelimiter(event.target.value)}
            />
          ) : null}
          <button
            type="button"
            onMouseDown={preserveSelection}
            disabled={textTableDelimiterMode === 'custom' && (customTextTableDelimiter.length !== 1 || /[\r\n"]/.test(customTextTableDelimiter))}
            onClick={() =>
              onTextToTable(resolveTextTableDelimiter(
                textTableDelimiterMode,
                customTextTableDelimiter,
              ))
            }
          >
            {textToTableLabel ?? 'Convert text to table'}
          </button>
        </span>
      ) : null}
      {onCitation ? <button type="button" onMouseDown={preserveSelection} onClick={onCitation}>{citationLabel}</button> : null}
      {onNote ? <button type="button" onMouseDown={preserveSelection} onClick={onNote}>{noteLabel}</button> : null}
      {onCrossReference ? <button type="button" onMouseDown={preserveSelection} onClick={onCrossReference}>{crossReferenceLabel}</button> : null}
      {onTranslate ? <button type="button" onMouseDown={preserveSelection} onClick={onTranslate}>{translateLabel ?? 'Translate'}</button> : null}
      {onAssistant ? <button type="button" onMouseDown={preserveSelection} onClick={onAssistant}>{assistantLabel ?? 'Assistant'}</button> : null}
    </div>
  );
}


function resolveTextTableDelimiter(
  mode: TextTableDelimiterMode,
  customDelimiter: string,
): string | undefined {
  switch (mode) {
    case 'tab': return '\t';
    case 'semicolon': return ';';
    case 'comma': return ',';
    case 'space': return ' ';
    case 'custom': return customDelimiter || undefined;
    case 'auto':
    default:
      return undefined;
  }
}
