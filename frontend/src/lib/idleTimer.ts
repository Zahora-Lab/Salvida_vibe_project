/**
 * #110 — Last user interaction, kept in sessionStorage so a reload doesn't
 * restart the inactivity count. Used by `useIdleLogout`, the login and the
 * logout.
 */

/** #110: minutes without any interaction before the session is closed. */
export const IDLE_TIMEOUT_MINUTES = 10;
export const IDLE_TIMEOUT_MS = IDLE_TIMEOUT_MINUTES * 60 * 1000;

const STORAGE_KEY = 'salvida:last-activity';

export function readLastActivity(): number | null {
  try {
    const value = Number(sessionStorage.getItem(STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function writeLastActivity(time: number): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, String(time));
  } catch {
    /* storage unavailable: the in-memory timer still works */
  }
}

/** Starts the inactivity count from now (call it right after logging in). */
export function resetIdleTimer(): void {
  writeLastActivity(Date.now());
}

/** Forgets the last activity (call it on logout). */
export function clearIdleTimer(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
