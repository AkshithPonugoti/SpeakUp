import type { QueryClient, UseQueryOptions } from '@tanstack/react-query';
import type { AuthUser } from '@workspace/api-client-react';

export type AuthStatus =
  | 'loading'
  | 'authenticated'
  | 'unauthenticated'
  | 'unavailable';

export interface AuthUserEnvelope {
  user: AuthUser | null;
}

export type AuthFetcher = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export const AUTH_QUERY_KEY = ['/api/auth/user'] as const;
export const AUTH_STALE_TIME = 30_000;
export const AUTH_REFRESH_INTERVAL = 60_000;

export class AuthRequestError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AuthRequestError';
    this.status = status;
  }
}

export async function fetchAuthUser(
  fetcher: AuthFetcher = globalThis.fetch,
  signal?: AbortSignal,
): Promise<AuthUserEnvelope> {
  let response: Response;
  try {
    response = await fetcher('/api/auth/user', {
      credentials: 'include',
      signal,
    });
  } catch (cause) {
    throw new AuthRequestError(
      'Authentication service is unavailable.',
      undefined,
      { cause },
    );
  }

  if (response.status === 401 || response.status === 403) {
    return { user: null };
  }
  if (!response.ok) {
    throw new AuthRequestError(
      'Authentication service is unavailable.',
      response.status,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (cause) {
    throw new AuthRequestError(
      'Authentication service returned an invalid response.',
      response.status,
      { cause },
    );
  }

  if (
    typeof payload !== 'object' ||
    payload === null ||
    !('user' in payload) ||
    (payload.user !== null &&
      (typeof payload.user !== 'object' ||
        payload.user === null ||
        !('id' in payload.user) ||
        typeof payload.user.id !== 'string'))
  ) {
    throw new AuthRequestError(
      'Authentication service returned an invalid response.',
      response.status,
    );
  }

  return payload as AuthUserEnvelope;
}

export function getAuthQueryOptions(
  fetcher?: AuthFetcher,
): UseQueryOptions<
  AuthUserEnvelope,
  AuthRequestError,
  AuthUserEnvelope,
  typeof AUTH_QUERY_KEY
> & { queryKey: typeof AUTH_QUERY_KEY } {
  return {
    queryKey: AUTH_QUERY_KEY,
    queryFn: ({ signal }) => fetchAuthUser(fetcher, signal),
    staleTime: AUTH_STALE_TIME,
    retry: false,
    networkMode: 'always',
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: AUTH_REFRESH_INTERVAL,
    refetchIntervalInBackground: false,
  };
}

export function getAuthStatus(
  data: AuthUserEnvelope | undefined,
  isPending: boolean,
  isError: boolean,
): AuthStatus {
  if (data?.user) return 'authenticated';
  if (isError) return 'unavailable';
  if (isPending) return 'loading';
  if (data?.user === null) return 'unauthenticated';
  return 'unavailable';
}

export function setCachedAuthUser(
  queryClient: QueryClient,
  user: AuthUser | null,
): void {
  queryClient.setQueryData<AuthUserEnvelope>(AUTH_QUERY_KEY, { user });
}
