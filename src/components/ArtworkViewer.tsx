import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Maximize, Minus, Plus, X } from 'lucide-react';
import { getImageEditingCopy } from '../i18n/imageEditing';
import { getVectorEditingCopy } from '../i18n/vectorEditing';
import { ArtworkTool } from './ArtworkWorkspace';
import './image-editor.css';

/** Display the saved asset and its annotations. This route never loads an
 * editing session, renders an editable SVG, or writes to the manuscript. */
export function ArtworkViewer({ children, locale, onClose, name, width, height }: {
  children: ReactNode; locale: string; onClose(): void; name?: string; width?: number; height?: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const titleId = useId(), descriptionId = useId();
  const copy = getImageEditingCopy(locale), vector = getVectorEditingCopy(locale);
  const [ratio, setRatio] = useState(width && height ? width / height : 1);
  const [zoom, setZoom] = useState(1);
  // Keep the inspected area centred when changing magnification. At the
  // fitted scale the whole saved artwork is visible even in landscape.
  const focus = useRef<{ x: number; y: number } | null>(null);
  function magnify(next: number) {
    const node = stage.current;
    if (node) focus.current = {
      x: (node.scrollLeft + node.clientWidth / 2) / node.scrollWidth,
      y: (node.scrollTop + node.clientHeight / 2) / node.scrollHeight,
    };
    setZoom(next);
  }
  useLayoutEffect(() => {
    const node = stage.current, point = focus.current;
    if (node && point) node.scrollTo(point.x * node.scrollWidth - node.clientWidth / 2, point.y * node.scrollHeight - node.clientHeight / 2);
    focus.current = null;
  }, [zoom]);
  useEffect(() => {
    const target = dialog.current, previous = document.activeElement;
    target?.showModal();
    return () => {
      target?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(<dialog className="image-editor-dialog artwork-viewer" ref={dialog} aria-labelledby={titleId}
    aria-describedby={descriptionId} onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => event.stopPropagation()}>
    <header className="image-editor-header">
      <h2 id={titleId}>{copy.preview}</h2><span className="artwork-name">{name}</span>
      <ArtworkTool icon={X} label={copy.closePreview} onClick={onClose} />
    </header>
    <div className="artwork-viewer-stage" ref={stage}>
      <div className="artwork-viewer-sheet" style={{ width: 'min(' + zoom * 100 + '%, ' + ratio * zoom * 100 + 'cqh)' }}
        onLoadCapture={event => {
          const image = event.target;
          if (image instanceof HTMLImageElement && image.naturalHeight && !image.closest('.omi-text-box-stage'))
            setRatio(image.naturalWidth / image.naturalHeight);
        }}>{children}</div>
    </div>
    <footer className="image-editor-footer">
      <div className="image-editor-actions" role="group" aria-label={vector.zoom}>
        <ArtworkTool icon={Minus} label={copy.zoomOut} disabled={zoom === 1} onClick={() => magnify(zoom / 2)} />
        <output>{zoom * 100}%</output>
        <ArtworkTool icon={Plus} label={copy.zoomIn} disabled={zoom === 8} onClick={() => magnify(zoom * 2)} />
        <ArtworkTool icon={Maximize} label={vector.fit} onClick={() => { setZoom(1); stage.current?.scrollTo(0, 0); }} />
      </div>
      <p className="image-editor-hint" id={descriptionId}>{copy.viewOnly}</p>
    </footer>
  </dialog>, document.body);
}
