import { useCodeEditor } from './code/useCodeEditor';
import { Check, CodeXml, ChevronDown, FilePenLine, LayoutTemplate, Printer, SpellCheck } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from '../i18n';
import { getWorkspaceSwitcherCopy } from '../i18n/workspaceSwitcher';
import { workspaceIds, workspaceRegistry, type WorkspaceId } from '../workspace/registry';
import { useStudioStore } from '../app/useStudioStore';
import { WorkspacePrintPreview } from './WorkspacePrintPreview';
import '../styles/workspace-switcher.css';

import { latexCopy } from '../i18n/latex';

const LatexManuscript = lazy(() => import('./code/latex/LatexManuscript'));
const icons = { 'file-pen-line': FilePenLine, 'spell-check': SpellCheck, 'layout-template': LayoutTemplate } as const;

interface WorkspaceSwitcherProps {
  active: WorkspaceId;
  available: readonly WorkspaceId[];
  onSelect: (mode: WorkspaceId) => void;
  unavailableReason?: string;
}

/** Controlled presentation switch: never creates an editor, document or
 * checkpoint. Unavailable modes are discoverable but cannot dispatch. */
export function WorkspaceSwitcher({ active, available, onSelect, unavailableReason }: WorkspaceSwitcherProps) {
  const { locale } = useTranslation();
  const copy = getWorkspaceSwitcherCopy(locale);
  const code = useCodeEditor(locale);
  const menuId = useId();
  const triggerId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const initialIndex = useRef(0);
  const [open, setOpen] = useState(false);
  const documentId = useStudioStore(state => state.hasOpenDocument ? state.manuscript.id : null);
  const [latexId, openLatex] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [enteringFullscreen, setEnteringFullscreen] = useState(false);
  useEffect(() => { setPreviewId(null); openLatex(null); }, [documentId]);
  const fullscreenRequest = useRef<Promise<void> | null>(null);
  useEffect(() => {
    const request = fullscreenRequest.current;
    if (!previewId || !request) return;
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setPreviewId(null);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      fullscreenRequest.current = null;
      void request.then(() => {
        if (!fullscreenRequest.current && document.fullscreenElement === document.documentElement)
          return document.exitFullscreen();
      }).catch(() => {});
    };
  }, [previewId]);
  const canLink = useStudioStore(state => state.manuscript.documentStructure?.kind !== 'project') && active === 'manuscript';
  const itemCount = workspaceIds.length + (canLink ? 3 : 2);
  const ActiveIcon = icons[workspaceRegistry[active].icon];

  const openMenu = (index = workspaceIds.indexOf(active)) => {
    initialIndex.current = index;
    setOpen(true);
  };
  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };
  useLayoutEffect(() => {
    if (open) itemRefs.current[initialIndex.current]?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
    };
  }, [open]);

  function handleItemKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = itemCount - 1;
    const target = event.key === 'ArrowDown' ? (index + 1) % itemCount
      : event.key === 'ArrowUp' ? (index + last) % itemCount
      : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (target !== null) {
      event.preventDefault();
      event.stopPropagation();
      itemRefs.current[target]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    } else if (event.key === 'Tab') {
      // Return the tab sequence to the trigger; allow native Tab/Shift+Tab.
      closeMenu(true);
    }
  }

  return (
    <div ref={rootRef} className="focus-workspace-switcher" data-workspace-switcher-mode={active}>
      <button ref={triggerRef} type="button" id={triggerId}
        className="focus-menu-button focus-workspace-switcher-trigger"
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        aria-label={copy.switcher + ': ' + copy.modes[active]} title={copy.switcher + ': ' + copy.modes[active]}
        onClick={() => { if (open) closeMenu(); else openMenu(); }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            const index = event.key === 'ArrowDown' ? 0 : itemCount - 1;
            if (open) itemRefs.current[index]?.focus(); else openMenu(index);
          } else if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            closeMenu(true);
          }
        }}>
        <ActiveIcon size={18} aria-hidden="true" />
        <ChevronDown size={11} aria-hidden="true" />
      </button>
      {open ? (
        <div className="focus-workspace-switcher-menu" id={menuId} role="menu" aria-label={copy.switcher}>
          {workspaceIds.map((mode, index) => {
            const ModeIcon = icons[workspaceRegistry[mode].icon];
            const enabled = available.includes(mode);
            const reasonId = menuId + '-' + mode + '-reason';
            return (
              <button key={mode} ref={element => { itemRefs.current[index] = element; }} type="button"
                role="menuitemradio" aria-checked={active === mode} aria-disabled={!enabled || undefined}
                aria-label={copy.modes[mode]} aria-describedby={enabled ? undefined : reasonId} tabIndex={-1}
                data-workspace-option={mode}
                onKeyDown={event => handleItemKey(event, index)}
                onClick={() => {
                  if (!enabled) return;
                  if (mode !== active) onSelect(mode);
                  closeMenu(true);
                }}>
                <ModeIcon size={17} aria-hidden="true" />
                <span className="focus-workspace-switcher-option-text">
                  <span>{copy.modes[mode]}</span>
                  {!enabled ? <small id={reasonId}>{unavailableReason ?? copy.pending}</small> : null}
                </span>
                {active === mode ? <Check size={16} aria-hidden="true" /> : <span aria-hidden="true" />}
              </button>
            );
          })}
          <button type="button" role="menuitem" tabIndex={-1} aria-disabled={!documentId || undefined}
            ref={element => { itemRefs.current[workspaceIds.length] = element; }}
            onKeyDown={event => handleItemKey(event, workspaceIds.length)}
            onClick={() => {
              if (!documentId || previewId) return;
              closeMenu(true);
              // Keep the user gesture, but open the modal only after the root
              // enters the top layer. Otherwise it can paint over the dialog.
              if (document.fullscreenEnabled && !document.fullscreenElement) {
                const request = document.documentElement.requestFullscreen({ navigationUI: 'hide' });
                fullscreenRequest.current = request;
                setEnteringFullscreen(true);
                const settled = () => {
                  if (fullscreenRequest.current === request) setEnteringFullscreen(false);
                };
                // A denied request still gets the viewport-filling dialog.
                void request.then(settled, settled);
              } else setEnteringFullscreen(false);
              setPreviewId(documentId);
            }}>
            <Printer size={17} aria-hidden="true" /><span>{copy.printPreview}</span>
          </button>
          <button type="button" role="menuitem" tabIndex={-1}
            ref={element => { itemRefs.current[workspaceIds.length + 1] = element; }}
            onKeyDown={event => handleItemKey(event, workspaceIds.length + 1)}
            onClick={() => { closeMenu(true); code.openCode(); }}>
            <CodeXml size={17} aria-hidden="true" /><span>{code.label}</span>
          </button>
          {canLink && <button type="button" role="menuitem" tabIndex={-1}
            ref={element => { itemRefs.current[workspaceIds.length + 2] = element; }}
            onKeyDown={event => handleItemKey(event, workspaceIds.length + 2)}
            onClick={() => { closeMenu(true); openLatex(documentId); }}>
            <FilePenLine size={17} aria-hidden="true" /><span>{latexCopy(locale).title}</span>
          </button>}
        </div>
      ) : null}
      {latexId && latexId === documentId && <Suspense fallback={null}><LatexManuscript id={latexId}
        lang={locale} close={() => openLatex(null)} /></Suspense>}
      {code.dialog}
      {previewId && previewId === documentId && !enteringFullscreen &&
        <WorkspacePrintPreview title={copy.printPreview} onClose={() => setPreviewId(null)} />}
    </div>
  );
}
