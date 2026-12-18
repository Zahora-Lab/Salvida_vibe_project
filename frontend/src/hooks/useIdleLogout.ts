import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/store/useAuthStore';
import { queryClient } from '@/lib/queryClient';
import {
  IDLE_TIMEOUT_MS,
  clearIdleTimer,
  readLastActivity,
  writeLastActivity,
} from '@/lib/idleTimer';

const WRITE_EVERY_MS = 15_000;
const CHECK_EVERY_MS = 30_000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/**
 * #110 — Logs the user out after `IDLE_TIMEOUT_MINUTES` (lib/idleTimer.ts) without any
 * interaction and sends them to the landing with a notice (#110: there the backend wakes up
 * while they read, before they log in again). The last activity is
 * kept in sessionStorage so a reload doesn't restart the count, and it is
 * checked again when the app comes back to the foreground (timers don't run
 * while a phone is asleep).
 */
export function useIdleLogout(): void {
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();

  useEffect(() => {
    let last = readLastActivity() ?? Date.now();
    let lastWrite = 0;
    let expired = false;

    const expire = async () => {
      if (expired) return;
      expired = true;
      clearIdleTimer();
      queryClient.clear();
      await logout();
      navigate('/?expired=1', { replace: true });
    };

    const isIdle = () => Date.now() - last >= IDLE_TIMEOUT_MS;

    const check = () => {
      if (isIdle()) void expire();
    };

    const onActivity = () => {
      if (expired) return;
      if (isIdle()) {
        void expire();
        return;
      }
      last = Date.now();
      if (last - lastWrite >= WRITE_EVERY_MS) {
        writeLastActivity(last);
        lastWrite = last;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') check();
    };

    check();
    if (!expired) {
      writeLastActivity(last);
      lastWrite = last;
    }

    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, onActivity, { passive: true, capture: true });
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, CHECK_EVERY_MS);

    return () => {
      for (const name of ACTIVITY_EVENTS) {
        window.removeEventListener(name, onActivity, { capture: true });
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', check);
      window.clearInterval(timer);
    };
  }, [logout, navigate]);
}
