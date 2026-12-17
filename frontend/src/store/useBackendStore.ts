import { create } from 'zustand';

/**
 * #110 — Whether the backend answered the wake-up call. Render's free plan
 * spins it down after 15 min without traffic and it takes about a minute to
 * boot. Login itself goes to Supabase and doesn't wait, but entering /app
 * after it waits for `ready`, so the app never opens without data.
 */
export type BackendStatus = 'waking' | 'ready' | 'error';

interface BackendState {
  status: BackendStatus;
  setStatus: (status: BackendStatus) => void;
}

export const useBackendStore = create<BackendState>((set) => ({
  status: 'waking',
  setStatus: (status) => set({ status }),
}));
