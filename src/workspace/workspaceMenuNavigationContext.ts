import { createContext } from 'react';
import type { DirectWorkspaceRoute } from './unifiedMenu';

/** Provided only during the integrated desktop DTP lifetime. The legacy
 * standalone DTP menu has no navigation port and retains its own categories. */
export const WorkspaceMenuNavigationContext = createContext<{
  routes: readonly DirectWorkspaceRoute[];
  open: (route: DirectWorkspaceRoute) => boolean;
} | null>(null);
