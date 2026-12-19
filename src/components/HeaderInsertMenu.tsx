import { useCodeEditor } from './code/useCodeEditor';
import { useStudioStore } from '../app/useStudioStore';
import { isExplicitAcceptanceMutationBlocked, useExplicitAcceptanceMutationBlocked } from '../editor/publicationEditorActivity';
import { ChevronDown, CodeXml, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useTranslation } from '../i18n';
import { getVisualElementsCopy } from '../i18n/visualElements';
import { UndoRedoControls } from './UndoRedoControls';
import { VisualInsertPanel } from './VisualInsertPanel';

import '../styles/header-insert-menu.css';

export function HeaderInsertMenu() {
  const { locale } = useTranslation();
  const copy = getVisualElementsCopy(locale);
  const code = useCodeEditor(locale);
  const blocked = useExplicitAcceptanceMutationBlocked(useStudioStore(state => state.manuscript.id));
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0, width: 0 });

  const updatePosition = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(416, window.innerWidth - 16);
    setPosition({ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)), width });
  };

  useEffect(() => {
    if (!open) return;

    const closeOnPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node) && !popoverRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    document.addEventListener('pointerdown', closeOnPointerDown);
    window.addEventListener('keydown', closeOnEscape);

    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('pointerdown', closeOnPointerDown);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  return (
    <div className="focus-insert-menu" ref={rootRef}>
      <UndoRedoControls />
      {code.dialog}
      <button
        ref={triggerRef}
        type="button"
        className="focus-insert-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open && !blocked}
        disabled={blocked}
        aria-label={copy.insertMenu}
        title={copy.insertMenu}
        onClick={() => { if (isExplicitAcceptanceMutationBlocked(useStudioStore.getState().manuscript.id)) return; updatePosition(); setOpen((current) => !current); }}
      >
        <Plus size={16} aria-hidden="true" />
        <span>{copy.insertMenu}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {open && !blocked ? createPortal(
        <div
          ref={popoverRef}
          className="focus-insert-menu-popover focus-insert-menu-popover--portal"
          style={{ position: 'fixed', top: position.top, left: position.left, right: 'auto', width: position.width, maxHeight: `calc(100dvh - ${position.top + 8}px - env(safe-area-inset-bottom, 0px))`, overflowY: 'auto' }}
          role="menu"
          aria-label={copy.insertMenu}
        >
          <div className="omi-visual-insert-actions code-insert-action">
            <button type="button" onClick={() => { setOpen(false); code.openCode(); }}>
              <CodeXml size={16} aria-hidden="true" />{code.label}
            </button>
          </div>
          <VisualInsertPanel compact onInserted={() => setOpen(false)} />
        </div>, document.body
      ) : null}
    </div>
  );
}
