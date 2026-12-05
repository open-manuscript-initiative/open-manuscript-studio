import { ChevronDown, ChevronRight } from 'lucide-react';
import { Children, isValidElement, cloneElement, useId, useState, type ReactNode } from 'react';
import { visiblePublicationRibbonTool, type PublicationWorkspaceArrangement, type PublicationToolId } from './publicationWorkspaceLayout';

/** A disclosure group for real publication actions. Collapse only hides the
 * controls, not their underlying panel, canvas, or document state. */
export function PublicationToolGroup({ id, label, icon, children, order, arrangement }: {
  id: string;
  label: string;
  icon: ReactNode;
  children: ReactNode;
  order?: readonly PublicationToolId[];
  arrangement?: PublicationWorkspaceArrangement;
}) {
  const contentId = useId();
  const [expanded, setExpanded] = useState(true);
  const actions = Children.toArray(children).map(child => {
    if (!isValidElement<{ panelId?: PublicationToolId; toolId?: PublicationToolId }>(child)) return { child, rank: -1 };
    const identity = child.props.panelId ?? child.props.toolId;
    return { child: identity ? cloneElement(child, { key: identity }) : child, rank: identity ? order?.indexOf(identity) ?? -1 : -1, hidden: Boolean(identity && arrangement && !visiblePublicationRibbonTool(identity, arrangement)) };
  }).filter(action => !('hidden' in action && action.hidden)).sort((a, b) => (a.rank < 0 ? 999 : a.rank) - (b.rank < 0 ? 999 : b.rank));
  return (
    <div className="publication-tool-group" data-publication-tool-group={id} role="group" aria-label={label}>
      <button type="button" className="publication-tool-group-toggle" aria-label={label}
        title={label} aria-expanded={expanded} aria-controls={contentId}
        onClick={() => setExpanded(current => !current)}>
        {icon}
        {expanded ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
      </button>
      <div id={contentId} className="publication-tool-group-actions" hidden={!expanded}>
        {actions.map(action => action.child)}
      </div>
    </div>
  );
}
