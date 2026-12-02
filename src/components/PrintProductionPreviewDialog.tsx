import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function PrintProductionPreviewDialog({ title, closeLabel, onClose, children, closeDisabled = false }: {
  title: string; closeLabel: string; onClose: () => void; children: ReactNode; closeDisabled?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const target = dialog.current;
    const previousFocus = document.activeElement;
    target?.showModal();
    return () => {
      target?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(<dialog ref={dialog} className="print-production-preview-dialog" aria-label={title}
    onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation(); }}
    onCancel={e => { e.preventDefault(); if (!closeDisabled) onClose(); }}>
    <header><h2>{title}</h2><button type="button" disabled={closeDisabled} onClick={onClose}>{closeLabel}</button></header>
    <div className="print-production-preview-body">{children}</div>
  </dialog>, document.body);
}
