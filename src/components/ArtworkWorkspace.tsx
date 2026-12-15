import { useId, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { PanelRight, type LucideIcon } from 'lucide-react';

export function ArtworkTool({ label, icon: Icon, ...props }: {
  label: string; icon: LucideIcon;
} & Omit<ComponentPropsWithoutRef<'button'>, 'children' | 'type'>) {
  return <button type="button" className="artwork-tool" aria-label={label} title={label} {...props}>
    <Icon size={17} aria-hidden="true" />
  </button>;
}

/** Both editing modes keep the canvas and inspector mounted when the dock
 * closes. A tool can reveal its own settings without resetting a draft. */
export function ArtworkWorkspace({ label, tools, toolbar, dock, dockLabel, hint, children, disabled }: {
  label: string; tools: (reveal: (target?: HTMLElement | null) => void, expanded: boolean) => ReactNode;
  toolbar: ReactNode; dock: ReactNode; dockLabel: string; hint: ReactNode; children: ReactNode; disabled?: boolean;
}) {
  const [expanded, setExpanded] = useState(true);
  const dockId = useId();
  function reveal(target?: HTMLElement | null) {
    setExpanded(true);
    if (!target) return;
    requestAnimationFrame(() => {
      if (!target.isConnected) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }
  return <div className="artwork-workspace" data-dock-open={expanded}>
    <div className="artwork-rail" role="toolbar" aria-label={label}>
      {tools(reveal, expanded)}
      <ArtworkTool label={dockLabel} icon={PanelRight} aria-expanded={expanded} aria-controls={dockId}
        disabled={disabled} onClick={() => setExpanded(current => !current)} />
    </div>
    <div className="artwork-center">
      <div className="artwork-context">{toolbar}</div>
      {children}
      <div className="artwork-status image-editor-hint">{hint}</div>
    </div>
    <div className="artwork-dock" hidden={!expanded} id={dockId}>{dock}</div>
  </div>;
}
