import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuthStore } from '@/store/useAuthStore';

/**
 * #101 — Public pages (landing, login) for visitors. A user who already has a
 * session goes straight to the app: the installed PWA opens at "/", and
 * otherwise a logged-in user had to wait on the landing for the backend.
 *
 * The page renders right away while the session is being read, so visitors
 * never wait for it.
 */
export default function GuestRoute({ children }: { children: ReactNode }) {
  const session = useAuthStore((s) => s.session);
  const isInitialized = useAuthStore((s) => s.isInitialized);

  if (isInitialized && session) {
    return <Navigate to="/app" replace />;
  }

  return <>{children}</>;
}
