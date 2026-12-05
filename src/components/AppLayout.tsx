import { useState, type ReactNode } from 'react';
import { AuthoringWorkspaceContext } from '../workspace/authoringWorkspaceContext';
import { CrossSectionClipboardController } from './CrossSectionClipboardController';
import { Footer } from './Footer';
import { Header } from './Header';

interface AppLayoutProps {
  children: ReactNode;
  onOpenMenu: () => void;
  onHome: () => void;
}

export function AppLayout({ children, onOpenMenu, onHome }: AppLayoutProps) {
  const [outlineOpen, setOutlineOpen] = useState(false);
  return (
    <AuthoringWorkspaceContext.Provider value={{ outlineOpen, setOutlineOpen }}>
    <div className="app-layout">
      <CrossSectionClipboardController />
      <Header onOpenMenu={onOpenMenu} onHome={onHome} />
      <main className="app-layout-main">{children}</main>
      <Footer />
    </div>
    </AuthoringWorkspaceContext.Provider>
  );
}
