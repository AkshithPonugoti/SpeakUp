import * as React from 'react';
import { clearPracticeHandoff } from './local-data';
import type { AuthRequestError, AuthStatus } from './auth-query';
import type { AuthUser } from '@workspace/api-client-react';

export type { AuthUser };

export interface AuthState {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isUnauthenticated: boolean;
  isUnavailable: boolean;
  isRefreshing: boolean;
  status: AuthStatus;
  error: AuthRequestError | null;
  login: () => void;
  logout: () => void;
  refresh: () => Promise<void>;
  setUser: (user: AuthUser | null) => void;
}

function getBasePath() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const base = (import.meta as any).env?.BASE_URL?.replace(/\/+$/, '') || '';
  return base === '/' ? '' : base;
}

function assignLocation(destination: string): void {
  if (typeof window.location.assign === 'function') {
    window.location.assign(destination);
  } else {
    window.location.href = destination;
  }
}

export function beginLogin(): void {
  assignLocation(`${getBasePath()}/login`);
}

export function beginLogout(): void {
  clearPracticeHandoff();
  const base = getBasePath();
  const returnTo = base ? `${base}/` : '/';
  assignLocation(`/api/logout?returnTo=${encodeURIComponent(returnTo)}`);
}

const unsupportedReactState: AuthState = {
  user: null,
  isLoading: false,
  isAuthenticated: false,
  isUnauthenticated: false,
  isUnavailable: true,
  isRefreshing: false,
  status: 'unavailable',
  error: null,
  login: beginLogin,
  logout: beginLogout,
  refresh: async () => {},
  setUser: () => {},
};

let AuthContext: React.Context<AuthState | undefined> | undefined;

export function getAuthContext(): React.Context<AuthState | undefined> {
  AuthContext ??= React.createContext<AuthState | undefined>(undefined);
  return AuthContext;
}

export function useAuth(): AuthState {
  // Some non-DOM test fixtures provide a minimal React shim. Navigation remains
  // usable there without introducing a second auth store or request path.
  if (typeof React.useContext !== 'function') return unsupportedReactState;
  const state = React.useContext(getAuthContext());
  if (!state) throw new Error('useAuth must be used within an AuthProvider');
  return state;
}
