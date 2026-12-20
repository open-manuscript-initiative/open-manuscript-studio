import { navigationCopy } from '../../i18n/codeNavigation';
import type { Direction, Trail } from './navigation';
import { useLayoutEffect, useRef } from 'react';
import { FolderTree, FileSearch, ArrowLeft, ArrowRight, X } from 'lucide-react';
import type { SourceUnit } from '../../editor/codeDocument';
import { editorTools } from '../../i18n/editorTools';

interface Props {
  trail: Trail; revisit: (direction: Direction) => void; quick: () => void;
  lang: string; files: SourceUnit[]; active: string; order: string[]; changed: Set<string>;
  busy: boolean; expanded: boolean; toggle: () => void; open: (id: string) => void; close: (id: string) => void;
}

export function SourceTabs({ lang, files, active, order, changed, busy, expanded, toggle, open, close, trail, revisit, quick }: Props) {
  const copy = editorTools(lang);
  const nav = navigationCopy(lang);
  const tab = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { tab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);
  const names = new Map(files.map(file => [file.id, file.name]));
  function tree(list: SourceUnit[], depth: number) {
    const folders = new Map<string, SourceUnit[]>();
    const leaves = [];
    for (const file of list) {
      const parts = file.name.split('/');
      const part = parts[depth]!;
      if (depth + 1 < parts.length && depth < 8) {
        const children = folders.get(part) ?? [];
        children.push(file);
        folders.set(part, children);
      } else {
        leaves.push(<button type="button" key={file.id} title={file.name} aria-label={file.name}
          aria-current={file.id === active} disabled={busy} onClick={() => open(file.id)}>
          {part}{changed.has(file.id) && ' •'}</button>);
      }
    }
    return <div>{[...folders].map(([key, children]) =>
      <details key={'folder/' + key} open><summary>{key}</summary>{tree(children, depth + 1)}</details>)}{leaves}</div>;
  }
  return <div className="code-files">
    <button type="button" title={copy.files} aria-label={copy.files} aria-expanded={expanded}
      onClick={toggle}><FolderTree /></button>
    <button type="button" title={nav.title + ' (Ctrl+P)'} aria-label={nav.title} disabled={busy} onClick={quick}><FileSearch /></button>
    <button type="button" title={nav.back + ' (Ctrl+Alt+←)'} aria-label={nav.back} disabled={busy || !trail.back.length}
      onClick={() => revisit('back')}><ArrowLeft /></button>
    <button type="button" title={nav.forward + ' (Ctrl+Alt+→)'} aria-label={nav.forward} disabled={busy || !trail.forward.length}
      onClick={() => revisit('forward')}><ArrowRight /></button>
    <div className="code-tabs" role="group" aria-label={copy.tabs}>
      {order.map(id => names.has(id) && <div key={id} className={id === active ? 'current' : ''}>
        <button type="button" aria-pressed={id === active} title={names.get(id)} ref={id === active ? tab : null}
          aria-label={names.get(id)} disabled={busy} onClick={() => open(id)}>
          {changed.has(id) && '• '}{names.get(id)}</button>
        <button type="button" aria-label={copy.close + ' · ' + names.get(id)} disabled={busy} onClick={() => close(id)}><X /></button>
      </div>)}
    </div>
    {expanded && <nav aria-label={copy.files}>{tree(files, 0)}</nav>}
  </div>;
}
