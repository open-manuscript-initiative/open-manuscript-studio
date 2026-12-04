import { ChevronDown, ChevronRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

/** A disclosure group for real publication actions. Collapse only hides the
 * controls, not their underlying panel, canvas, or document state. */
export function PublicationToolGroup({ id, label, icon, children }: {
  id: string;
  label: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  const contentId = useId();
  const [expanded, setExpanded] = useState(true);
  return (
    <div className="publication-tool-group" data-publication-tool-group={id} role="group" aria-label={label}>
      <button type="button" className="publication-tool-group-toggle" aria-label={label}
        title={label} aria-expanded={expanded} aria-controls={contentId}
        onClick={() => setExpanded(current => !current)}>
        {icon}
        {expanded ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
      </button>
      <div id={contentId} className="publication-tool-group-actions" hidden={!expanded}>
        {children}
      </div>
    </div>
  );
}
