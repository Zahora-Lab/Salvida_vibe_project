import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

/**
 * #110: the session lives in sessionStorage, not localStorage, so it only
 * lasts while the app (tab or installed PWA) stays open. Opening the app
 * again shows the landing and asks for the login, which also gives the
 * backend time to wake up before any data is requested.
 */
function sessionOnlyStorage(): Storage | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    // Sessions saved by earlier versions in localStorage: drop them once.
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith('sb-') && key.endsWith('-auth-token')) {
        window.localStorage.removeItem(key);
      }
    }
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: sessionOnlyStorage(),
    persistSession: true,
    autoRefreshToken: true,
  },
});
