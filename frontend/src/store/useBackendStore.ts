import { create } from 'zustand';

/**
 * #110 — Whether the backend answered the wake-up call. Render's free plan
 * spins it down after 15 min without traffic and it takes about a minute to
 * boot, so the login buttons wait for `ready` instead of letting the user in
 * to an app that can't load any data yet.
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
