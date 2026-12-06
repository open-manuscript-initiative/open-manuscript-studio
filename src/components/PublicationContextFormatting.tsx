import { VolumeFormattingStatus } from './VolumeFormattingStatus';
import { CaseSensitive, Pilcrow, SlidersHorizontal, Omega } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useFormattingStore } from '../editor/useFormattingEditor';
import { getRichTextCopy } from '../i18n/richText';
import type { SupportedLocale } from '../i18n/types';
import { DirectFormattingPanel, directFormattingLabel, ParagraphFormattingPanel, paragraphFormattingLabel } from './DirectFormattingPanel';

import { PublicationSpecialCharacters, publicationSpecialCharactersLabel } from './PublicationSpecialCharacters';

type FormattingMode = 'character' | 'paragraph';

/** Only the last editable text surface inside this publication may be changed.
 * The authoring editor, other documents and frame inspectors are not targets. */
export function PublicationContextFormatting({ locale, hint }: { locale: SupportedLocale; hint: string }) {
  const target = useFormattingStore(state => state.target);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<FormattingMode>('character');
  const [expanded, setExpanded] = useState(false);
  const [charactersOpen, setCharactersOpen] = useState(false);
  const [, setRevision] = useState(0);
  const candidate = target?.editor;
  const owner = host?.closest('.publication-style-editor');
  const editor = candidate && owner && !candidate.isDestroyed && candidate.isEditable
    && candidate.view.dom.closest('.publication-style-editor') === owner
    && candidate.view.dom.closest('.publication-document-body')
    ? candidate : null;

  useEffect(() => {
    if (!candidate || candidate.isDestroyed) return;
    const update = () => setRevision(value => value + 1);
    candidate.on('transaction', update);
    return () => { candidate.off('transaction', update); };
  }, [candidate]);

  const richCopy = getRichTextCopy(locale);
  const characterLabel = directFormattingLabel(locale);
  const paragraphLabel = paragraphFormattingLabel(locale);
  const available = !!editor && (mode === 'character'
    ? !!editor.schema.marks.omiFontSize : !!editor.schema.nodes.paragraph?.spec.attrs?.omiAlign);
  const changeMode = (next: FormattingMode) => { setMode(next); setExpanded(false); setCharactersOpen(false); };

  return <div ref={setHost} className="publication-context-formatting" data-editor-formatting-controls="true">
    <VolumeFormattingStatus locale={locale} />
    <div className="publication-context-formatting-row">
      <div className="publication-context-formatting-modes" role="group" aria-label={richCopy.toolbar}>
        <button type="button" aria-label={characterLabel} title={characterLabel} aria-pressed={mode === 'character'}
          onMouseDown={event => event.preventDefault()} onClick={() => changeMode('character')}><CaseSensitive size={18} aria-hidden="true" /></button>
        <button type="button" aria-label={paragraphLabel} title={paragraphLabel} aria-pressed={mode === 'paragraph'}
          onMouseDown={event => event.preventDefault()} onClick={() => changeMode('paragraph')}><Pilcrow size={18} aria-hidden="true" /></button>
      </div>
      {available && editor ? <div className="publication-context-formatting-scroll">
        {mode === 'character' ? <DirectFormattingPanel key={editor.instanceId} editor={editor} locale={locale} compact />
          : <ParagraphFormattingPanel key={editor.instanceId} editor={editor} locale={locale} compact />}
      </div> : <span className="publication-context-formatting-hint">{hint}</span>}
      <button type="button" aria-label={publicationSpecialCharactersLabel(locale)} title={publicationSpecialCharactersLabel(locale)}
        disabled={!editor} aria-expanded={charactersOpen && !!editor} onMouseDown={event => event.preventDefault()}
        onClick={() => { setExpanded(false); setCharactersOpen(value => !value); }}><Omega size={17} aria-hidden="true" /></button>
      <button type="button" className="publication-context-formatting-more" aria-label={richCopy.more} title={richCopy.more}
        aria-expanded={expanded && available} disabled={!available}
        onMouseDown={event => event.preventDefault()} onClick={() => { setCharactersOpen(false); setExpanded(value => !value); }}>
        <SlidersHorizontal size={17} aria-hidden="true" />
      </button>
    </div>
    {charactersOpen && editor ? <div className="publication-context-formatting-details"><PublicationSpecialCharacters key={editor.instanceId} editor={editor} locale={locale} /></div> : null}
    {expanded && available && editor ? <div className="publication-context-formatting-details">
      {mode === 'character' ? <DirectFormattingPanel key={editor.instanceId} editor={editor} locale={locale} />
        : <ParagraphFormattingPanel key={editor.instanceId} editor={editor} locale={locale} />}
    </div> : null}
  </div>;
}
