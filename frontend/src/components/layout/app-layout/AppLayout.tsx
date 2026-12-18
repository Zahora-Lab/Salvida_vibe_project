import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from '../sidebar/Sidebar';
import DemoModeBanner from '../../features/app/demo-mode-banner/DemoModeBanner';
import { PageMeta } from '../../features/app/page-meta';
import { Spinner } from '@/components/ui/spinner';
import { useUIStore } from '@/store/useUIStore';
import './AppLayout.css';

/** Shown in the content area while a page's code is downloading (#116). */
function ContentLoader() {
  return (
    <div className="app-layout__loader">
      <Spinner />
    </div>
  );
}

export default function AppLayout() {
  const sidebarOpen = useUIStore((s) => s.sidebarOpen);
  const setSidebarOpen = useUIStore((s) => s.setSidebarOpen);

  return (
    <div className="app-layout">
      {/* #105: the private app must not be indexed. */}
      <PageMeta noindex />
      <DemoModeBanner />
      <div
        className={`app-layout__backdrop${sidebarOpen ? ' app-layout__backdrop--visible' : ''}`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />
      <Sidebar />
      <main className="app-layout__main">
        {/*
          #116: CSS fade-in instead of a motion animation (its end state is the
          normal, visible style, so it can never get stuck at opacity 0), and a
          Suspense of its own so loading a page doesn't hide the whole layout.
        */}
        <div className="app-layout__content">
          <Suspense fallback={<ContentLoader />}>
            <Outlet />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
