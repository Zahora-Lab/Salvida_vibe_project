import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const logout = vi.fn(() => Promise.resolve());

vi.mock('@/store/useAuthStore', () => ({
  useAuthStore: (selector: (s: { logout: typeof logout }) => unknown) => selector({ logout }),
}));

import { useIdleLogout } from './useIdleLogout';
import { IDLE_TIMEOUT_MS, readLastActivity } from '@/lib/idleTimer';

function Protected() {
  useIdleLogout();
  return <p>app</p>;
}

function renderApp() {
  return render(
    <MemoryRouter initialEntries={['/app']}>
      <Routes>
        <Route path="/app" element={<Protected />} />
        <Route path="/" element={<p>landing</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('useIdleLogout (#110)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    logout.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('logs out and goes to the login after the idle timeout', async () => {
    renderApp();
    expect(screen.getByText('app')).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(IDLE_TIMEOUT_MS + 30_000);
    });

    expect(logout).toHaveBeenCalledTimes(1);
    expect(screen.getByText('landing')).toBeInTheDocument();
    expect(readLastActivity()).toBeNull();
  });

  it('keeps the session while the user interacts', async () => {
    renderApp();

    for (let i = 0; i < 4; i++) {
      await act(async () => {
        vi.advanceTimersByTime(IDLE_TIMEOUT_MS / 2);
        window.dispatchEvent(new Event('pointerdown'));
      });
    }

    expect(logout).not.toHaveBeenCalled();
    expect(screen.getByText('app')).toBeInTheDocument();
  });

  it('logs out at once when the stored last activity is already too old (reload)', async () => {
    sessionStorage.setItem('salvida:last-activity', String(Date.now() - IDLE_TIMEOUT_MS - 1));

    await act(async () => {
      renderApp();
    });

    expect(logout).toHaveBeenCalledTimes(1);
    expect(screen.getByText('landing')).toBeInTheDocument();
  });
});
