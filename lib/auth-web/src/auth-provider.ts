import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getAuthQueryOptions,
  getAuthStatus,
  setCachedAuthUser,
} from './auth-query';
import {
  beginLogin,
  beginLogout,
  getAuthContext,
  type AuthState,
  type AuthUser,
} from './use-auth';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const query = useQuery(getAuthQueryOptions());
  const status = getAuthStatus(query.data, query.isPending, query.isError);
  const user = query.data?.user ?? null;

  const login = React.useCallback(beginLogin, []);
  const setUser = React.useCallback(
    (nextUser: AuthUser | null) => setCachedAuthUser(queryClient, nextUser),
    [queryClient],
  );
  const logout = React.useCallback(() => {
    setCachedAuthUser(queryClient, null);
    beginLogout();
  }, [queryClient]);
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query.refetch]);

  const value = React.useMemo<AuthState>(
    () => ({
      user,
      isLoading: status === 'loading',
      isAuthenticated: status === 'authenticated',
      isUnauthenticated: status === 'unauthenticated',
      isUnavailable: status === 'unavailable',
      isRefreshing: query.isFetching && status !== 'loading',
      status,
      error: query.error,
      login,
      logout,
      refresh,
      setUser,
    }),
    [
      user,
      status,
      query.isFetching,
      query.error,
      login,
      logout,
      refresh,
      setUser,
    ],
  );

  return React.createElement(getAuthContext().Provider, { value }, children);
}
